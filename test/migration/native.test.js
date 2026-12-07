import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertMigrationConfig, codexTurn, AUTOMATION_PAUSED } from '../../src/migration-policy.js';
import { auditCodexEvent } from '../../src/codex-tool-audit.js';
import { createToolRecorder } from '../../src/tool-audit.js';
import { resolveTurn } from '../../src/turn-context.js';
import { resolveTargetChatTurn } from '../../src/target-chat-context.js';
import { calls } from './fixtures.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-migration-'));
process.env.DATA_DIR = path.join(tmp, 'data');
process.env.WORKSPACE_DIR = path.join(tmp, 'owner');
process.env.GUEST_WORKSPACE_DIR = path.join(tmp, 'guest');
process.env.CODEX_HOME = path.join(tmp, 'codex-home');
process.env.CODEX_MODEL = 'gpt-6.1-sol';
process.env.CODEX_REASONING_EFFORT = 'high';
process.env.CODEX_MAX_RETRIES = '0';
process.env.OWNER_TOOL_PROFILE = 'audit';
fs.mkdirSync(process.env.DATA_DIR);
fs.writeFileSync(path.join(process.env.DATA_DIR, 'sessions.json'), JSON.stringify({ 'oc_dm': 'preserved-thread', other: 'untouched-thread' }));
const native = await import('../../src/codex.js');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('unverified settings fail closed; audit and shadow are accepted', () => {
  assertMigrationConfig({ OWNER_TOOL_PROFILE: 'audit', DAILY_SESSION: 'shadow' });
  for (const e of [{ BMS_TOOL_ENABLED: '1' }, { BRAIN_TOOL_ENABLED: '1' }, { OWNER_TOOL_PROFILE: 'strict' }, { DAILY_SESSION: 'on' }, { CLAUDE_FALLBACK_BIN: '/no' }]) {
    assert.throws(() => assertMigrationConfig(e), { code: 'CODEX_MIGRATION_BLOCKED' });
  }
  assert.throws(() => assertMigrationConfig({DAILY_SESSION:' ON '}), {code:'CODEX_MIGRATION_BLOCKED'});
  assert.equal(AUTOMATION_PAUSED, true);
});

test('source public owner group, unknown schedule and specialized tools never gain owner execution', async () => {
  const before = calls.length;
  for (const turn of [
    resolveTurn({ source: 'chat', isOwner: true, chatType: 'group', chatId: 'g', senderOpenId: 'owner' }),
    resolveTurn({ source: 'chat', isOwner: false, chatType: 'p2p', chatId: 'g', senderOpenId: 'guest' }),
    resolveTurn({ source: 'sched', isOwner: true, schedDest: 'other', ownerDmKnown: false }),
    resolveTurn({ source: 'heartbeat', isOwner: true }),
    resolveTurn({ source: 'handoff', isOwner: true }),
  ]) await assert.rejects(native.runCodex('blocked', 'private canary', true, [], null, { turn }), { code: 'CODEX_MIGRATION_BLOCKED' });
  assert.equal(calls.length, before);
});

test('native invocation preserves Codex model and existing thread; no Claude options', async () => {
  const invocation = native.buildCodexInvocation('oc_dm', true, ['/mock/image.png']);
  assert.equal(invocation.args[0], 'exec');
  assert.ok(invocation.args.includes('resume'));
  assert.ok(invocation.args.includes('preserved-thread'));
  assert.ok(invocation.args.includes('gpt-6.1-sol'));
  assert.ok(invocation.args.includes('/mock/image.png'));
  assert.ok(!invocation.args.some(a => /allowedTools|strict-mcp|stream-json|dangerously/.test(a)));
  assert.ok(native.buildCodexArgs(null,true,[],{feishuTools:true}).some(a=>a.includes('mcp_servers.feishu')));
  assert.ok(!native.buildCodexArgs(null,true,[],{feishuTools:false}).some(a=>a.includes('mcp_servers.feishu')));
  const answer = await native.runCodex('oc_dm', 'mock', true);
  assert.equal(answer, 'MOCK_CODEX_REPLY');
  const sessions = JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR, 'sessions.json')));
  assert.equal(sessions.other, 'untouched-thread');
  assert.equal(sessions.oc_dm, 'codex-native-thread');
  assert.ok(!JSON.stringify(calls[0].args).includes('claude'));
});

test('target owner group keeps owner workspace, chat session and existing Feishu MCP without new MCP', async () => {
  const turn = resolveTargetChatTurn({ isOwner: true, chatType: 'group', chatId: 'oc_group', senderOpenId: 'owner', profile: 'audit', bizOn: true, brainOn: true });
  assert.equal(turn.private, false); assert.equal(turn.sessionKey, 'oc_group'); assert.equal(turn.workspace, 'owner');
  assert.equal(turn.biz, false); assert.equal(turn.brain, false);
  const before = calls.length;
  assert.equal(await native.runCodex(turn.sessionKey, 'group mock', true, [], null, { turn }), 'MOCK_CODEX_REPLY');
  const call = calls[before];
  assert.equal(call.options.cwd, native.WORKSPACE_DIR);
  assert.ok(call.args.some(x => x.includes('mcp_servers.feishu')));
  assert.ok(!call.args.some(x => /mcp_servers\.(biz|brain)/.test(x)));
  assert.equal(native.getSessionId('oc_group'), 'codex-native-thread');
});

test('explicit guest permission retains native guest sandbox and per-user session; default stays blocked', async () => {
  const turn = resolveTargetChatTurn({ isOwner: false, chatType: 'group', chatId: 'group', senderOpenId: 'guest' });
  delete process.env.ALLOW_NON_OWNER;
  await assert.rejects(native.runCodex(turn.sessionKey, 'guest mock', false, [], null, { turn }), { code: 'CODEX_MIGRATION_BLOCKED' });
  process.env.ALLOW_NON_OWNER = 'true';
  try {
    const before = calls.length;
    assert.equal(await native.runCodex(turn.sessionKey, 'guest mock', false, [], null, { turn }), 'MOCK_CODEX_REPLY');
    const call = calls[before];
    assert.equal(call.options.cwd, native.GUEST_WORKSPACE_DIR);
    assert.equal(call.args[call.args.indexOf('--sandbox') + 1], 'read-only');
    assert.ok(!call.args.some(x => /mcp_servers|network_access=true|--add-dir/.test(x)));
    assert.equal(turn.sessionKey, 'guest:group:guest');
    await assert.rejects(native.runCodex('spoof', 'guest mock', true, [], null, { turn }), { code: 'CODEX_MIGRATION_BLOCKED' });
  } finally { delete process.env.ALLOW_NON_OWNER; }
});

test('audit consumes actual native JSONL once and omits command arguments', () => {
  const file = path.join(tmp, 'audit.jsonl');
  const recorder = createToolRecorder({ file });
  const item = { id: 'one', type: 'command_execution', command: 'echo TOP_SECRET_CANARY', exit_code: 0, status: 'completed' };
  auditCodexEvent({ type: 'item.started', item }, recorder);
  auditCodexEvent({ type: 'item.completed', item }, recorder);
  recorder.flush(); recorder.flush();
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].includes('TOP_SECRET_CANARY'));
  assert.equal(JSON.parse(lines[0]).cmd, 'echo');
});


test('paused scheduler never recovers, fires or notifies even with enabled and running definitions', async () => {
  const { startScheduler } = await import('../../src/scheduler.js');
  const schedulesDir = path.join(tmp, 'schedules'); fs.mkdirSync(schedulesDir);
  fs.writeFileSync(path.join(schedulesDir, 'due.json'), JSON.stringify({ enabled: true, when: new Date(Date.now()-1000).toISOString(), prompt: 'canary', chat_id: 'oc_0123456789abcdef' }));
  fs.writeFileSync(path.join(schedulesDir, 'bad.json'), '{bad');
  const stateFile = path.join(tmp, 'sched-state.json');
  const state = JSON.stringify({ 'due.json': { status: 'running', at: new Date().toISOString() } }); fs.writeFileSync(stateFile,state);
  let actions = 0;
  const scheduler = startScheduler({ schedulesDir, stateFile, paused: true, onFire: () => actions++, notifyOwner: () => actions++, sendApprovalCard: () => actions++ });
  await scheduler.whenIdle(); await scheduler.idle(); scheduler.stop();
  assert.equal(actions,0); assert.equal(scheduler.paused,true); assert.equal(fs.readFileSync(stateFile,'utf8'),state);
});

test('shutdown queue journals unprocessed messages with zero notification and zero replay', async () => {
  const { createOwnerMessageQueue } = await import('../../src/message-queue.js');
  const unprocessed=[]; let actions=0; let draining=false;
  const queue=createOwnerMessageQueue({ enabled:true, shutdownNotify:false, onUnprocessed: entries => unprocessed.push(...entries), isDraining:()=>draining, reply:()=>actions++, react:async()=>true, startTurn:()=>actions++ });
  queue.turnStarted('chat');
  await queue.offer('chat',{message:{message_id:'om_pending'},text:'pending',seq:1});
  draining=true;
  assert.equal(queue.flushForShutdown(),1); queue.turnEnded('chat');
  assert.equal(actions,0); assert.deepEqual(unprocessed,[{messageId:'om_pending',key:'chat'}]);
  assert.equal(queue.size('chat'),0);
});

test('daily shadow records rounds without replacing native session or starting a handoff', async () => {
  const { createDailySession, dailySessionConfig } = await import('../../src/daily-session.js');
  let t=Date.now(); let forbidden=0;
  const daily=createDailySession({ config:dailySessionConfig({DAILY_SESSION:'shadow'}), dataDir:path.join(tmp,'shadow'),workspaceDir:path.join(tmp,'owner'),now:()=>t, getSessionId:()=>native.getSessionId('oc_dm'),restoreSession:()=>forbidden++,resetSession:()=>forbidden++,enqueue:()=>forbidden++,runClaude:()=>forbidden++,log:()=>{} });
  daily.start();
  for(let i=0;i<2;i++) {
    const toolTurn={runClaude:async()=> 'recorded answer',withReceipt:x=>x};
    const prompt=daily.beforeTurn({sessionKey:'oc_dm',prompt:'owner prompt',text:'owner prompt',isOwner:true,chatType:'p2p',route:{lane:'chat',prompt:'owner prompt'},toolTurn});
    assert.equal(prompt,'owner prompt'); await toolTurn.runClaude(); t+=86400000;
  }
  daily.stop(); assert.equal(forbidden,0); assert.equal(native.getSessionId('oc_dm'),'codex-native-thread');
});
