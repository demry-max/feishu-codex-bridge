import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
export const calls = [];
export const sends = [];
export default function spawn(bin, args, options) {
  calls.push({ bin, args, options });
  const child = new EventEmitter();
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.pid = 123456;
  child.kill = () => true;
  child.stdin.on('finish', () => setImmediate(() => {
    for (const event of [
      { type: 'thread.started', thread_id: 'codex-native-thread' },
      { type: 'item.started', item: { id: 'tool1', type: 'command_execution', command: 'echo private-argument' } },
      { type: 'item.completed', item: { id: 'tool1', type: 'command_execution', command: 'echo private-argument', exit_code: 0, status: 'completed' } },
      { type: 'item.completed', item: { id: 'answer1', type: 'agent_message', text: 'MOCK_CODEX_REPLY' } },
      { type: 'turn.completed', usage: { input_tokens: 2, output_tokens: 3 } },
    ]) child.stdout.write(JSON.stringify(event) + '\n');
    child.emit('close', 0);
  }));
  return child;
}
spawn.sync = (bin, args) => String(bin).includes('definitely-not-a-real-codex-binary')
  ? { status: null, error: Object.assign(new Error('synthetic missing executable'), { code: 'ENOENT' }), stdout: '', stderr: '' }
  : ({ status: 0, stdout: args[0] === '--version' ? 'codex-cli 0.147.0' : '/mock/codex', stderr: '' });
export const Domain = { Lark: 'lark', Feishu: 'feishu' };
export const LoggerLevel = { info: 1, error: 2, fatal: 3 };
export class Client {
  constructor() {
    const send = async (payload) => { sends.push(payload); return { code: 0, data: { message_id: 'mock-msg', chat_id: 'oc_mockdm00000000001' } }; };
    this.im = { v1: { message: { create: send, reply: send, list: async () => ({ code: 0, data: { items: [], has_more: false } }) },
      messageReaction: { create: async () => ({ code: 0 }) } } };
  }
  request() { return Promise.resolve({ code: 0, bot: { open_id: 'ou_mockbot' } }); }
}
export class EventDispatcher { register(handlers) { this.handlers = handlers; return this; } }
export class WSClient {
  constructor(options) { this.options = options; }
  getConnectionStatus() { return { state: 'connected' }; }
  start({ eventDispatcher }) {
    this.options.onReady();
    const handler = eventDispatcher.handlers['im.message.receive_v1'];
    const event = { sender: { sender_id: { open_id: 'ou_mockowner' } }, message: {
      message_id: 'om_smoke', chat_id: 'oc_mockdm00000000001', chat_type: 'p2p', message_type: 'text',
      create_time: String(Date.now()), content: JSON.stringify({ text: '请处理这个模拟任务' }),
    } };
    setTimeout(async () => {
      if (sends.length !== 0 || calls.length !== 0) { console.error('MOCK_STARTUP_FAIL autonomous action'); process.exit(9); }
      await handler(event);
      await handler(event); // Persistent ingest dedupe must suppress the duplicate.
      setTimeout(() => {
        const replies = sends.filter(x => JSON.stringify(x).includes('MOCK_CODEX_REPLY'));
        if (replies.length !== 1) { console.error('MOCK_SMOKE_FAIL reply count', replies.length); process.exit(9); }
        console.log('MOCK_SMOKE_PASS replies=1 duplicate_suppressed=1 native_spawn=' + calls.length);
        const beforeShutdown = sends.length;
        process.once('exit', () => {
          if (sends.length !== beforeShutdown) console.error('MOCK_LIFECYCLE_FAIL shutdown outbound');
          else console.log('MOCK_LIFECYCLE_PASS startup_outbound=0 shutdown_outbound=0');
        });
        process.emit('SIGTERM');
      }, 50);
    }, 25);
  }
}
