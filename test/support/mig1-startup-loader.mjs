import fs from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { calls, Client as BaseClient } from '../migration/fixtures.mjs';

export { Domain, EventDispatcher, LoggerLevel } from '../migration/fixtures.mjs';

const counts = { create: 0, reply: 0, reaction: 0, patch: 0, list: 0 };
let wsOptions;

export function resolve(specifier, context, nextResolve) {
  if (specifier === '@larksuiteoapi/node-sdk') {
    return { url: import.meta.url, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}

function countCall(kind, call) {
  return async (...args) => {
    counts[kind]++;
    return call(...args);
  };
}

export class Client extends BaseClient {
  constructor(...args) {
    super(...args);
    const { message, messageReaction } = this.im.v1;
    message.create = countCall('create', message.create);
    message.reply = countCall('reply', message.reply);
    message.patch = countCall('patch', () => ({ code: 0 }));
    message.list = countCall('list', message.list);
    messageReaction.create = countCall('reaction', messageReaction.create);
  }
}

export class WSClient {
  constructor(options) {
    wsOptions = options;
  }

  start() {
    wsOptions.onReady();
  }
}

export async function reconnectAndStop() {
  // Give startup self-checks and their callbacks an event loop turn.
  await setImmediate();
  wsOptions.onReconnecting(1);
  wsOptions.onReconnected();
  await setImmediate();
  process.once('exit', () => {
    fs.writeFileSync('calls.json', JSON.stringify({ ...counts, codex: calls.length }));
  });
  process.emit('SIGTERM');
}
