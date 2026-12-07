import assert from 'node:assert/strict';
import fs from 'node:fs';
import spawn, { calls, sends, Client as BaseClient } from './fixtures.mjs';
export { Domain, LoggerLevel, EventDispatcher } from './fixtures.mjs';
const scenario = process.env.MIGRATION_SCENARIO;
export default function mockSpawn(...args) {
  const child = spawn(...args);
  if (scenario === 'receipt-failure') {
    child.stdin.removeAllListeners('finish');
    child.stdin.on('finish', () => setImmediate(() => { child.stderr.write('synthetic model failed'); child.emit('close', 1); }));
  }
  return child;
}
mockSpawn.sync = spawn.sync;
let attachments = 0;
if (scenario?.startsWith('receipt-')) {
  const append = fs.appendFileSync;
  fs.appendFileSync = (file, text, ...options) => {
    const trigger = scenario === 'receipt-arrival' ? 'received-outcome-unknown' : scenario === 'receipt-completion' ? 'reply-completed' : 'outcome-unknown';
    if (String(file).endsWith('/migration-unprocessed.jsonl') && (scenario === 'receipt-failure' ? String(text).includes('turn-or-reply-failed') : String(text).includes(`"state":"${trigger}"`))) {
      throw Object.assign(new Error('synthetic disk full'), { code: 'ENOSPC' });
    }
    return append(file, text, ...options);
  };
}
export class Client extends BaseClient {
  constructor(...args) {
    super(...args);
    this.im.v1.messageResource = { get: async () => { attachments++; throw new Error('synthetic attachment access'); } };
  }
}
export class WSClient {
  constructor(options) { this.options = options; }
  getConnectionStatus() { return { state: 'connected' }; }
  start({ eventDispatcher }) {
    this.options.onReady();
    const receive = eventDispatcher.handlers['im.message.receive_v1'];
    const event = (id, text, type = 'text') => ({ sender: { sender_id: { open_id: scenario === 'access' ? 'ou_mockguest' : 'ou_mockowner' } }, message: {
      message_id: id, chat_id: 'oc_mockdm00000000001', chat_type: process.env.MOCK_CHAT_TYPE || 'p2p', message_type: type,
      mentions: [{ id: { open_id: 'ou_mockbot' } }], create_time: String(Date.now()),
      content: JSON.stringify(type === 'image' ? { image_key: 'synthetic-image' } : type === 'file' ? { file_key: 'synthetic-file', file_name: 'synthetic.txt' } : { text }),
    } });
    setTimeout(async () => {
      try {
        assert.equal(sends.length, 0); assert.equal(calls.length, 0);
        if (scenario === 'access') {
          const allowed = /^(1|true|yes)$/i.test(process.env.ALLOW_NON_OWNER || 'false');
          const items = allowed ? [['/status', 'text'], ['ordinary model request', 'text']] : [['/status', 'text'], ['/model', 'text'], ['/tasks', 'text'], ['/help', 'text'], ['/new', 'text'], ['ordinary model request', 'text'], ['', 'image'], ['', 'file']];
          for (let i = 0; i < items.length; i++) await receive(event(`om_access_${i}`, ...items[i]));
          await new Promise(resolve => setTimeout(resolve, 40));
          const serialized = sends.map(x => JSON.stringify(x));
          const denials = serialized.filter(x => x.includes('该机器人默认仅限 owner 使用'));
          if (allowed) {
            assert.equal(denials.length, 0); assert.ok(serialized.some(x => x.includes('会话'))); assert.ok(serialized.some(x => x.includes('MOCK_CODEX_REPLY')));
            assert.equal(calls.length, 1); assert.equal(calls[0].options.cwd, process.env.GUEST_WORKSPACE_DIR);
            assert.ok(!calls[0].args.some(x => /mcp_servers|network_access=true|--add-dir/.test(x)));
          }
          else { assert.equal(denials.length, items.length); assert.equal(sends.length, items.length); }
          assert.equal(attachments, 0); if (!allowed) assert.equal(calls.length, 0);
        } else if (scenario === 'owner-group-tasks') {
          await receive(event('om_tasks_view', '/tasks'));
          await receive(event('om_tasks_approval', '/tasks approve synthetic-code'));
          assert.equal(calls.length, 0); assert.equal(sends.length, 2);
          const view = JSON.stringify(sends[0]);
          assert.match(view, /SAFE_GROUP_TASK/); assert.match(view, /暂停/);
          assert.match(view, /上次/); assert.match(view, /下次/); assert.match(view, /model-fast/);
          assert.doesNotMatch(view, /PRIVATE_PROMPT_CANARY|PRIVATE_DEST_CANARY|确认码/);
          assert.match(JSON.stringify(sends[1]), /定时任务确认只在私聊里处理/);
        } else {
          await receive(event('om_receipt', scenario === 'receipt-failure' ? '/do synthetic' : 'synthetic owner request'));
          await new Promise(resolve => setTimeout(resolve, 40));
          if (scenario === 'receipt-arrival') { assert.equal(calls.length, 0); assert.equal(sends.length, 0); }
          else if (scenario === 'receipt-completion') { assert.equal(calls.length, 1); assert.equal(sends.length, 1); assert.ok(JSON.stringify(sends[0]).includes('MOCK_CODEX_REPLY')); }
          else {
            assert.equal(calls.length, 1); assert.equal(sends.length, 1);
            if (scenario === 'owner-group') {
              assert.equal(calls[0].options.cwd, process.env.WORKSPACE_DIR);
              assert.equal(calls[0].args.some(x => x.includes('mcp_servers.feishu')), process.env.FEISHU_TOOLS !== 'false');
              assert.ok(!calls[0].args.some(x => /mcp_servers\.(biz|brain)/.test(x)));
            }
          }
        }
        console.log('REWORK_CASE_PASS ' + scenario);
        const before = sends.length;
        process.once('exit', () => { if (sends.length !== before) console.error('REWORK_LIFECYCLE_FAIL'); else console.log('REWORK_ZERO_AUTONOMOUS_SEND'); });
        process.emit('SIGTERM');
      } catch (error) { console.error('REWORK_CASE_FAIL', error); process.exit(9); }
    }, 25);
  }
}
