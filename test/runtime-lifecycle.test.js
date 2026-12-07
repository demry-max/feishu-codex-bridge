import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MigrationBlocked } from '../src/migration-policy.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-runtime-test-'));
process.env.CODEX_HOME = path.join(root, 'codex-home');
process.env.DATA_DIR = path.join(root, 'data');
process.env.WORKSPACE_DIR = path.join(root, 'owner');
process.env.GUEST_WORKSPACE_DIR = path.join(root, 'guest');
process.env.CONTEXT_NUDGE_TOKENS = '100';
process.env.CODEX_IDLE_TIMEOUT_MS = '1500';
process.env.CODEX_MAX_RUNTIME_MS = '5000';
process.env.CODEX_MAX_RETRIES = '1';
process.env.CODEX_BIN = path.join(root, 'fake-codex');
const cliCalls = path.join(root, 'cli-calls');
fs.writeFileSync(cliCalls, '');
fs.writeFileSync(process.env.CODEX_BIN, `#!${process.execPath}
require('node:fs').appendFileSync(${JSON.stringify(cliCalls)}, 'started\\n');
let input = '';
process.stdin.on('data', d => input += d);
process.stdin.on('end', () => {
  const emit = e => console.log(JSON.stringify(e));
  if (input.includes('INSPECT_CALL')) {
    emit({type:'item.completed',item:{type:'agent_message',text:JSON.stringify({args:process.argv.slice(2),input,cwd:process.cwd()})}});
    return;
  }
  if (input.includes('HANG')) { setInterval(() => {}, 1000); return; }
  emit({type:'thread.started',thread_id:input.includes('PRECISE_CONTEXT') ? '0199458e-1234-7890-abcd-123456789abc' : 'fixture-thread'});
  if (input.includes('PARTIAL_CRASH')) {
    emit({type:'item.completed',item:{type:'agent_message',text:'partial'}});
    process.exitCode = 1;
    return;
  }
  if (input.includes('FAIL_AFTER_TOOL')) {
    emit({type:'item.started', item:{type:'command_execution', command:'write'}});
    emit({type:'turn.failed', error:{message:'Connection lost'}});
    process.exitCode = 1;
    return;
  }
  if (input.includes('FAIL_EARLY')) {
    emit({type:'turn.failed', error:{message:'Connection lost'}});
    process.exitCode = 1;
    return;
  }
  emit({type:'item.completed',item:{type:'agent_message',text:'progress'}});
  emit({type:'item.started',item:{type:'command_execution'}});
  setTimeout(() => {
    emit({type:'item.completed',item:{type:'agent_message',text:'done'}});
    emit({type:'turn.completed',usage:{input_tokens:9000000,cached_input_tokens:8000000,output_tokens:10}});
  }, input.includes('SLOW') ? 200 : 0);
});
`, { mode: 0o755 });
const r = await import('../src/codex.js');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

test('tool-heavy aggregate usage persists thread and progress without triggering memory recycle', async () => {
  const progress = [];
  assert.equal(await r.runCodex('normal', 'task', true, [], t => progress.push(t)), 'done');
  assert.deepEqual(progress, ['progress']);
  // CLI usage sums input across tool rounds; it is not current context occupancy.
  assert.equal(r.getContextTokens('normal'), 0);
  assert.equal(r.consumeMemoryNudge('normal'), false);
  await r.runCodex('normal', 'task', true);
  assert.equal(r.shouldRecycleSession('normal'), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR, 'sessions.json'))).normal, 'fixture-thread');
});

test('scheduled turns are blocked before CLI invocation or session persistence', async () => {
  const sessionFile = path.join(process.env.DATA_DIR, 'sessions.json');
  const readSessions = () => fs.existsSync(sessionFile) ? fs.readFileSync(sessionFile) : null;
  const sessionsBefore = readSessions();
  const callsBefore = fs.readFileSync(cliCalls);
  await assert.rejects(r.runCodex('sched:weekly', 'task', true), (error) => {
    assert.ok(error instanceof MigrationBlocked);
    assert.equal(error.code, 'CODEX_MIGRATION_BLOCKED');
    assert.equal(error.capability, '主动任务模型调用');
    return true;
  });
  assert.deepEqual(fs.readFileSync(cliCalls), callsBefore);
  assert.deepEqual(readSessions(), sessionsBefore);
  assert.equal(r.sessionKeysWithPrefix('sched:').length, 0);
});

test('reset during running turn prevents thread and context revival', async () => {
  await r.runCodex('reset-chat', 'SLOW', true, [], () => r.resetSession('reset-chat'));
  assert.equal(r.sessionKeysWithPrefix('reset-chat').length, 0);
  assert.equal(r.getContextTokens('reset-chat'), 0);
});

test('tool execution followed by network failure must never replay', async () => {
  const progress = [];
  await assert.rejects(r.runCodex('fail-tool', 'FAIL_AFTER_TOOL', true, [], t => progress.push(t)), e => {
    assert.equal(e.producedOutput, true);
    assert.match(e.message, /未自动重试/);
    return true;
  });
  assert.equal(progress.length, 0);
});

test('cancel during early retry backoff prevents another invocation', async () => {
  await assert.rejects(r.runCodex('retry', 'FAIL_EARLY', true, [], () => {
    setTimeout(() => r.abortRetries('retry'), 10);
  }), e => e.cancelled === true);
  assert.equal(r.isRunning('retry'), false);
});

test('runCodex carries lane and task overrides into CLI and injected prompt', async (t) => {
  r.setRuntimeConfig({ model: 'astra', effort: 'high', execModel: 'sol', execEffort: 'low' }, { persist: false });
  const call = JSON.parse(await r.runCodex('owner-dm', 'INSPECT_CALL', true, ['photo.png'], null, {
    chatType: 'p2p', lane: 'exec', model: 'terra', effort: 'medium',
  }));
  assert.ok(call.args.includes('gpt-5.6-terra'));
  assert.ok(call.args.includes('model_reasoning_effort="medium"'));
  assert.ok(call.args.includes('photo.png'));
  assert.match(call.input, /本轮车道：执行/);
  assert.match(call.input, /gpt-5.6-terra/);
  assert.match(call.input, /本轮文件回传目录/);
  const previousAllowNonOwner = process.env.ALLOW_NON_OWNER;
  process.env.ALLOW_NON_OWNER = 'true';
  t.after(() => {
    if (previousAllowNonOwner === undefined) delete process.env.ALLOW_NON_OWNER;
    else process.env.ALLOW_NON_OWNER = previousAllowNonOwner;
  });
  const guest = JSON.parse(await r.runCodex('guest', 'INSPECT_CALL', false));
  assert.equal(guest.cwd, fs.realpathSync(process.env.GUEST_WORKSPACE_DIR));
  assert.ok(guest.args.includes('read-only'));
  assert.ok(!guest.args.some(arg => arg.includes('mcp_servers.feishu')));
  assert.doesNotMatch(guest.input, /长期记忆（桥接自动加载）|本轮文件回传目录/);
});

test('cancel terminates a running CLI and clears running state', async () => {
  const promise = r.runCodex('cancel', 'SLOW', true, [], () => r.cancelRun('cancel'));
  await assert.rejects(promise, e => e.cancelled === true);
  assert.equal(r.isRunning('cancel'), false);
});

test('silent CLI is killed at the idle timeout and never retried', async () => {
  const progress = [];
  await assert.rejects(r.runCodex('timeout', 'HANG', true, [], t => progress.push(t)), /无活动超时/);
  assert.equal(r.isRunning('timeout'), false);
  assert.deepEqual(progress, []);
});

test('precise rollout occupancy triggers nudge and successful flush recycles at adaptive threshold', async () => {
  const dir = path.join(process.env.CODEX_HOME, 'sessions', '2026', '09', '16');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'rollout-2026-09-16-0199458e-1234-7890-abcd-123456789abc.jsonl');
  const write = (tokens, window = 100) => fs.writeFileSync(file, JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: tokens, output_tokens: 2 }, model_context_window: window } } }) + '\n');
  write(90); // 92 >= min(configured 100, window 100 * 90%)
  await r.runCodex('precise', 'PRECISE_CONTEXT', true);
  assert.equal(r.getContextTokens('precise'), 92);
  assert.equal(r.consumeMemoryNudge('precise'), true);
  assert.equal(await r.runCodex('precise', 'PRECISE_CONTEXT PARTIAL_CRASH', true), 'partial');
  assert.equal(r.shouldRecycleSession('precise'), false);
  assert.equal(r.consumeMemoryNudge('precise'), true); // crashed flush remains pending
  await r.runCodex('precise', 'PRECISE_CONTEXT', true);
  assert.equal(r.shouldRecycleSession('precise'), true);
  assert.equal(r.shouldRecycleSession('precise'), false);
  assert.equal(r.consumeMemoryNudge('precise'), true);
  await assert.rejects(r.runCodex('precise', 'PRECISE_CONTEXT FAIL_AFTER_TOOL', true));
  assert.equal(r.shouldRecycleSession('precise'), false);
  assert.equal(r.consumeMemoryNudge('precise'), true); // failure restores reminder
  write(20);
  await r.runCodex('precise', 'PRECISE_CONTEXT', true);
  assert.equal(r.shouldRecycleSession('precise'), false);
  write(120, 1000); // configured ceiling 100 is lower than 90% of window
  await r.runCodex('precise', 'PRECISE_CONTEXT', true);
  assert.equal(r.consumeMemoryNudge('precise'), true);
  fs.rmSync(file);
  await r.runCodex('precise', 'PRECISE_CONTEXT', true);
  assert.equal(r.getContextTokens('precise'), 0);
  assert.equal(r.shouldRecycleSession('precise'), false);
});
