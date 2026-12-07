import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { RECOMMENDED_SCOPES, TOOL_REQUIREMENTS } from '../src/feishu-scopes.js';
import * as messages from '../src/messages.js';
import { AUTOMATION_PAUSED } from '../src/migration-policy.js';
import { startScheduler } from '../src/scheduler.js';

const repo = path.resolve(import.meta.dirname, '..');
const guardLoader = new URL('./support/mig1-startup-loader.mjs', import.meta.url);
const mockLoader = new URL('./migration/mock-loader.mjs', import.meta.url);
const networkGuard = new URL('./migration/network-guard.mjs', import.meta.url);
const entry = new URL('../src/index.js', import.meta.url);

function scratchDirectory(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig1-guards-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

for (const ownerDmState of ['missing', 'corrupt']) {
  test('minimal startup, reconnect and SIGTERM send nothing with owner DM ' + ownerDmState, (t) => {
    const dir = scratchDirectory(t);
    const dataDir = path.join(dir, 'data');
    const workspace = path.join(dir, 'owner');
    const schedulesDir = path.join(workspace, 'schedules');
    fs.mkdirSync(dataDir);
    fs.mkdirSync(schedulesDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'owner.json'), JSON.stringify({ open_id: 'ou_fixtureowner' }));
    const ownerDmFile = path.join(dataDir, 'owner-dm.json');
    if (ownerDmState === 'corrupt') fs.writeFileSync(ownerDmFile, '{');

    const when = new Date(Date.now() - 1000).toISOString();
    const job = JSON.stringify({ name: 'fixture', when, enabled: true, prompt: 'fixture' });
    const dueFile = path.join(schedulesDir, 'due.json');
    const recoveryFile = path.join(schedulesDir, 'recover.json');
    fs.writeFileSync(dueFile, job);
    fs.writeFileSync(recoveryFile, job);
    const state = JSON.stringify({ 'recover.json': { when, at: when, status: 'running' } });
    const stateFile = path.join(dataDir, 'schedule-state.json');
    fs.writeFileSync(stateFile, state);

    const result = childProcess.spawnSync(process.execPath, [
      '--import', fileURLToPath(networkGuard),
      '--loader', mockLoader.href,
      '--loader', guardLoader.href,
      '--input-type=module',
      '-e', 'await import(process.argv[1]); await (await import(process.argv[2])).reconnectAndStop();',
      entry.href, guardLoader.href,
    ], {
      cwd: dir,
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        DATA_DIR: dataDir,
        WORKSPACE_DIR: workspace,
        GUEST_WORKSPACE_DIR: path.join(dir, 'guest'),
        CODEX_HOME: path.join(dir, 'codex'),
        BRIDGE_APPROVAL_KEY_FILE: path.join(dir, 'approval-key'),
        FEISHU_APP_ID: 'cli_mock0000000000',
        FEISHU_APP_SECRET: 'mock-only-not-a-credential',
        NETWORK_EXPECT_SCOPE: '1',
      },
      encoding: 'utf8',
      timeout: 6000,
    });
    if (result.error) throw result.error;
    const output = result.stdout + result.stderr;
    assert.equal(result.status, 143, output);
    assert.match(output, /\[ws\] 就绪（onReady）/);
    assert.match(output, /\[ws\] 已重连/);
    assert.match(output, /owner 私聊目的地：未知/);
    assert.match(output, /NETWORK_GUARD_PASS mocked=auth,scopes blocked=0 allowed_real=0/);
    assert.doesNotMatch(output, /NETWORK_GUARD_FAIL|uncaughtException|unhandledRejection/);
    const counts = JSON.parse(fs.readFileSync(path.join(dir, 'calls.json'), 'utf8'));
    assert.deepEqual(counts, { create: 0, reply: 0, reaction: 0, patch: 0, list: 0, codex: 0 });
    assert.equal(AUTOMATION_PAUSED, true);
    assert.equal(fs.readFileSync(stateFile, 'utf8'), state);
    assert.equal(fs.readFileSync(dueFile, 'utf8'), job);
    assert.equal(fs.readFileSync(recoveryFile, 'utf8'), job);
    assert.equal(fs.existsSync(path.join(dataDir, 'heartbeat-state.json')), false);
    assert.equal(fs.existsSync(path.join(dataDir, 'last-startup-notice')), false);
    if (ownerDmState === 'corrupt') assert.equal(fs.readFileSync(ownerDmFile, 'utf8'), '{');
    else assert.equal(fs.existsSync(ownerDmFile), false);
  });
}

test('paused scheduler leaves an enabled due job and its state untouched', async (t) => {
  const dir = scratchDirectory(t);
  const schedulesDir = path.join(dir, 'schedules');
  const stateFile = path.join(dir, 'schedule-state.json');
  fs.mkdirSync(schedulesDir);
  const job = JSON.stringify({
    name: 'fixture', when: new Date(Date.now() - 1000).toISOString(), enabled: true, prompt: 'fixture',
  });
  const jobFile = path.join(schedulesDir, 'due.json');
  fs.writeFileSync(jobFile, job);
  const fired = [];
  const scheduler = startScheduler({
    schedulesDir, stateFile, paused: true, onFire: (task) => fired.push(task.name),
  });
  t.after(() => scheduler.stop());
  await scheduler.whenIdle();
  assert.deepEqual(fired, []);
  assert.equal(fs.existsSync(stateFile), false);
  assert.equal(fs.readFileSync(jobFile, 'utf8'), job);
});

const docxXml = [
  '<?xml version="1.0"?>',
  '<w:document xmlns:w="word"><w:body>',
  '<w:p><w:r><w:t>合同&amp;补充协议</w:t></w:r></w:p>',
  '<w:p><w:r><w:t>第一条</w:t><w:tab/><w:t>期限&lt;三年&gt;</w:t></w:r></w:p>',
  '<w:p><w:r><w:t>换行</w:t><w:br/><w:t>内容&#x4E2D;</w:t></w:r></w:p>',
  '</w:body></w:document>',
].join('');
const docxText = '合同&补充协议\n第一条\t期限<三年>\n换行\n内容中';

test('docx parser retains Word text, entities and layout', () => {
  assert.equal(messages.docxXmlToText(docxXml), docxText);
});

test('buildPrompt extracts and fences the contents of a downloaded docx', async (t) => {
  const dir = scratchDirectory(t);
  const attachment = path.join(dir, 'incoming', 'om_fixture', 'fixture.DOCX');
  const unzip = t.mock.method(childProcess, 'execFile', (command, args, _options, callback) => {
    assert.equal(command, 'unzip');
    assert.deepEqual(args, ['-p', attachment, 'word/document.xml']);
    assert.equal(fs.readFileSync(attachment, 'utf8'), 'mock archive');
    callback(null, docxXml, '');
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  const client = {
    im: { v1: { messageResource: { get: async () => ({
      writeFile: async (file) => fs.writeFileSync(file, 'mock archive'),
    }) } } },
  };
  const built = await messages.buildPrompt(client, {
    message_id: 'om_fixture',
    message_type: 'file',
    content: JSON.stringify({ file_key: 'fixture', file_name: 'fixture.DOCX' }),
  }, dir);
  assert.equal(unzip.mock.callCount(), 1);
  assert.match(built.prompt, /<<<UNTRUSTED_[a-f0-9]+ 来源：DOCX 正文>>>/);
  assert.ok(built.prompt.includes(docxText));
  assert.deepEqual(built.attachments, [attachment]);
});

for (const { type, content } of [
  { type: 'image', content: { image_key: 'fixture-image' } },
  { type: 'file', content: { file_key: 'fixture-file', file_name: 'fixture.txt' } },
  { type: 'post', content: { content: [[{ tag: 'img', image_key: 'fixture-image' }]] } },
]) {
  test(`buildPrompt names an available file or image reader for ${type} attachments`, async (t) => {
    const dir = scratchDirectory(t);
    const client = {
      im: { v1: { messageResource: { get: async () => ({
        writeFile: async (file) => fs.writeFileSync(file, 'mock attachment'),
      }) } } },
    };
    const built = await messages.buildPrompt(client, {
      message_id: 'om_fixture',
      message_type: type,
      content: JSON.stringify(content),
    }, dir);
    assert.equal(built.attachments.length, 1);
    assert.match(built.prompt, /可用的文件\/图像读取工具/);
    assert.doesNotMatch(built.prompt, /Read 工具/);
  });
}

test('Feishu tool scope requirements equal the target baseline table', () => {
  assert.deepEqual(TOOL_REQUIREMENTS, [
    { tool: 'doc_read', anyOf: ['docx:document:readonly', 'docx:document'] },
    { tool: 'doc_append', anyOf: ['docx:document:write_only', 'docx:document'] },
    { tool: 'wiki 链接解析', anyOf: ['wiki:node:read', 'wiki:wiki:readonly', 'wiki:wiki'] },
    { tool: 'bitable_tables', anyOf: ['base:table:read', 'bitable:app:readonly', 'bitable:app'] },
    { tool: 'bitable_fields', anyOf: ['base:field:read', 'bitable:app:readonly', 'bitable:app'] },
    { tool: 'bitable_records', anyOf: ['base:record:read', 'bitable:app:readonly', 'bitable:app'] },
    { tool: 'bitable_create_record', anyOf: ['base:record:create', 'bitable:app'] },
    { tool: 'bitable_update_record', anyOf: ['base:record:update', 'bitable:app'] },
    { tool: 'sheet_read', anyOf: ['sheets:spreadsheet:readonly', 'sheets:spreadsheet:read', 'sheets:spreadsheet'] },
    { tool: 'sheet_write', anyOf: ['sheets:spreadsheet:write_only', 'sheets:spreadsheet'] },
  ]);
  assert.deepEqual(RECOMMENDED_SCOPES, [
    'docx:document', 'docx:document:readonly', 'bitable:app', 'bitable:app:readonly',
    'wiki:wiki:readonly', 'sheets:spreadsheet', 'sheets:spreadsheet:readonly',
  ]);
});

test('repository gitignore covers the generated scheduler approval key', () => {
  const result = childProcess.spawnSync('git', [
    '-c', 'core.excludesFile=/dev/null', 'check-ignore', '-v', '--', '.env.sched-approval-key',
  ], { cwd: repo, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^\.gitignore:\d+:\.env\.\*\t\.env\.sched-approval-key\n$/);
});

test('migration verifier keeps the OS network-deny prefix on every Node invocation', () => {
  const verifier = fs.readFileSync(path.join(repo, 'scripts', 'verify-migration.py'), 'utf8');
  assert.match(verifier, /^sandbox=\['\/usr\/bin\/sandbox-exec','-p','\(version 1\)\(allow default\)\(deny network\*\)'\]$/m);
  assert.deepEqual(verifier.match(/subprocess\.run\([^\n]+/g)?.map((call) => call.split(',cwd=')[0]), [
    'subprocess.run(sandbox+[node]+args',
    "subprocess.run(sandbox+[node,'--check',str(source)]",
  ]);
});
