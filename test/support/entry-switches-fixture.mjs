import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { Client as BaseClient, sends } from '../migration/fixtures.mjs';
import { handleScheduledFailure as reportScheduledFailure } from '../../src/outbound.js';
import { startScheduler as startRealScheduler } from '../../src/scheduler.js';

export { Domain, EventDispatcher, LoggerLevel } from '../migration/fixtures.mjs';
export * from '../../src/codex-mechanisms.js';
export * from '../../src/outbound.js';
export * from '../../src/scheduler.js';

const entry = new URL('../../src/index.js', import.meta.url).href;
const stubbedImports = new Set([
  '@larksuiteoapi/node-sdk', './codex-mechanisms.js', './outbound.js', './scheduler.js',
]);

export function resolve(specifier, context, nextResolve) {
  if (context.parentURL === entry && stubbedImports.has(specifier)) {
    return { url: import.meta.url, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}

const chatId = 'oc_mockdm00000000001';
const ownerId = 'ou_mockowner';
const patches = [];
const reactions = [];
const runs = [];
const operations = [];
const running = new Map();
let receive;
let fireScheduledJob;
let runDiagnosis;

export class Client extends BaseClient {
  constructor() {
    super();
    this.im.v1.message.patch = async (payload) => { patches.push(payload); return { code: 0 }; };
    this.im.v1.messageReaction.create = async ({ path, data }) => {
      reactions.push([path.message_id, data.reaction_type.emoji_type]);
      return { code: 0 };
    };
  }
}

export class WSClient {
  constructor(options) { this.options = options; }

  start({ eventDispatcher }) {
    receive = eventDispatcher.handlers['im.message.receive_v1'];
    this.options.onReady();
  }
}

export function runClaude(key, prompt, _isOwner, _attachments, onProgress, options) {
  operations.push(['run', key]);
  return new Promise((resolve, reject) => {
    const run = { key, prompt, onProgress, options, resolve, reject };
    runs.push(run);
    running.set(key, run);
  }).finally(() => running.delete(key));
}

export function isRunning(key) { return running.has(key); }

export function cancelRun(key) {
  operations.push(['cancel', key]);
  const run = running.get(key);
  if (!run) return false;
  running.delete(key);
  run.reject(Object.assign(new Error('mock cancelled'), { cancelled: true }));
  return true;
}

export function abortRetries(key) {
  operations.push(['abortRetries', key]);
  return false;
}

export function startScheduler(options) {
  assert.equal(options.paused, true);
  fireScheduledJob = options.onFire;
  return startRealScheduler(options);
}

export async function handleScheduledFailure(options) {
  runDiagnosis = options.runDiagnosis;
  return reportScheduledFailure(options);
}

async function send(id, text, chatType = 'p2p') {
  await receive({
    sender: { sender_id: { open_id: ownerId } },
    message: {
      message_id: id, chat_id: chatId, chat_type: chatType, message_type: 'text',
      create_time: String(Date.now()), content: JSON.stringify({ text }),
      mentions: chatType === 'group' ? [{ id: { open_id: 'ou_mockbot' } }] : [],
    },
  });
  // Drain the serialized turn after the event handler has accepted the message.
  await setImmediate();
}

const replyBodiesFor = (id) => sends.filter((send) => send.path?.message_id === id).map((send) => send.data.content);

async function verifyProgress({ enabled }) {
  await send('om_progress', 'ordinary turn');
  assert.equal(runs.length, 1);
  const { onProgress, resolve } = runs[0];
  if (enabled) {
    assert.equal(typeof onProgress, 'function');
    await onProgress('first progress');
    await onProgress('second progress');
    assert.equal(replyBodiesFor('om_progress').length, 1);
    assert.match(replyBodiesFor('om_progress')[0], /处理中.*first progress/);
    assert.equal(patches.length, 1);
    assert.equal(patches[0].path.message_id, 'mock-msg');
    assert.match(patches[0].data.content, /second progress/);
  } else {
    assert.equal(onProgress, null);
    assert.deepEqual(replyBodiesFor('om_progress'), []);
  }
  resolve('FINAL_REPLY');
  await setImmediate();
  const replies = replyBodiesFor('om_progress');
  assert.equal(replies.length, enabled ? 2 : 1);
  assert.match(replies.at(-1), /FINAL_REPLY/);
  assert.equal(patches.length, enabled ? 2 : 0);
  if (enabled) assert.match(patches[1].data.content, /已完成/);
}

async function verifyModel() {
  await send('om_model', '/model');
  const replies = replyBodiesFor('om_model');
  assert.equal(replies.length, 1);
  assert.match(replies[0], /\/model astra high/);
  assert.match(replies[0], /\/model exec sol/);
  assert.doesNotMatch(replies[0], /fable|sonnet/i);
}

async function verifyBusy({ queued, cancelled, chatType }) {
  await send('om_first', 'first task', chatType);
  assert.equal(runs.length, 1);
  await send('om_next', 'new task', chatType);
  if (cancelled) {
    assert.deepEqual(operations, [['run', chatId], ['cancel', chatId], ['abortRetries', chatId], ['run', chatId]]);
    assert.deepEqual(replyBodiesFor('om_first'), []);
  } else {
    assert.deepEqual(operations, [['run', chatId]]);
    if (queued) {
      assert.deepEqual(reactions.filter(([id]) => id === 'om_next'), [['om_next', 'OnIt']]);
    } else {
      assert.match(replyBodiesFor('om_next')[0], /上一个任务还在跑/);
    }
    runs[0].resolve('FIRST_REPLY');
    await setImmediate();
    assert.match(replyBodiesFor('om_first')[0], /FIRST_REPLY/);
  }
  if (queued || cancelled) {
    assert.equal(runs.length, 2);
    assert.equal(runs[1].prompt, 'new task');
    assert.deepEqual(replyBodiesFor('om_next'), []);
    runs[1].resolve('NEXT_REPLY');
    await setImmediate();
    assert.match(replyBodiesFor('om_next')[0], /NEXT_REPLY/);
  } else {
    assert.equal(runs.length, 1);
  }
}

async function verifyDiagnosis({ model }) {
  // Capture the adapter with a synthetic failure. The production reporter
  // still suppresses diagnostics, and the real scheduler stays paused.
  const fire = fireScheduledJob({ _file: 'fixture.json', chat_id: chatId, prompt: 'mock task' });
  assert.equal(runs.length, 1);
  runs[0].reject(new Error('mock scheduled failure'));
  await fire;
  assert.equal(runs.length, 1);

  const diagnosis = runDiagnosis();
  assert.equal(runs.length, 2);
  assert.equal(runs[1].options.model, model);
  assert.equal(runs[1].options.effort, 'low');
  runs[1].resolve('MOCK_DIAGNOSIS');
  await diagnosis;
}

export async function verify(scenario, expected) {
  const cases = {
    progress: verifyProgress,
    model: verifyModel,
    busy: verifyBusy,
    diagnosis: verifyDiagnosis,
  };
  await cases[scenario](expected);
}
