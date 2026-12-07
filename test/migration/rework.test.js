import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const cwd = path.resolve(import.meta.dirname, '../..');
function runScenario(scenario, extra) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'migration-rework-'));
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => ['PATH', 'TMPDIR', 'LANG', 'LC_ALL'].includes(key)));
    Object.assign(env, { HOME: temp, CODEX_HOME: path.join(temp, 'home'), DATA_DIR: path.join(temp, 'data'), WORKSPACE_DIR: path.join(temp, 'owner'), GUEST_WORKSPACE_DIR: path.join(temp, 'guest'), DOTENV_CONFIG_PATH: path.join(temp, 'absent.env'), BRIDGE_APPROVAL_KEY_FILE: path.join(temp, 'approval-key'), FEISHU_APP_ID: 'cli_mock0000000000', FEISHU_APP_SECRET: 'mock-only-not-a-credential', OWNER_OPEN_ID: 'ou_mockowner', OWNER_TOOL_PROFILE: 'audit', SCHED_APPROVAL_MODE: 'button', DAILY_SESSION: 'shadow', FEISHU_TOOLS: 'false', BMS_TOOL_ENABLED: '0', BRAIN_TOOL_ENABLED: '0', CODEX_MAX_RETRIES: '0', SHUTDOWN_GRACE_SEC: '1', STARTUP_NOTICE: 'true', BRIDGE_BACKFILL: 'on', HEARTBEAT_ENABLED: 'true', MIGRATION_SCENARIO: scenario }, extra);
    env.NETWORK_EXPECT_SCOPE = env.FEISHU_TOOLS === 'false' ? '0' : '1';
    if (scenario === 'owner-group-tasks') {
      fs.mkdirSync(path.join(temp, 'owner/schedules'), { recursive: true });
      fs.writeFileSync(path.join(temp, 'owner/schedules/fixture.json'), JSON.stringify({ name: 'SAFE_GROUP_TASK', enabled: true, when: '* * * * *', action: 'model-fast', prompt: 'PRIVATE_PROMPT_CANARY', chat_id: 'PRIVATE_DEST_CANARY' }));
    }
    const definition = scenario === 'owner-group-tasks' ? fs.readFileSync(path.join(temp, 'owner/schedules/fixture.json'), 'utf8') : null;
    const result = spawnSync(process.execPath, ['--import', path.join(cwd, 'test/migration/network-guard.mjs'), '--loader', './test/migration/rework-loader.mjs', 'src/index.js'], { cwd, env, encoding: 'utf8', timeout: 6000 });
    const output = result.stdout + result.stderr;
    assert.equal(result.status, 143, output);
    assert.match(output, /REWORK_CASE_PASS/);
    assert.match(output, new RegExp(`NETWORK_GUARD_PASS mocked=${env.NETWORK_EXPECT_SCOPE === '1' ? 'auth,scopes' : 'none'} blocked=0 allowed_real=0`));
    assert.doesNotMatch(output, /NETWORK_GUARD_FAIL/);
    console.log(`REWORK_NETWORK_PROOF scenario=${scenario} feishu=${env.FEISHU_TOOLS} ${output.match(/NETWORK_GUARD_PASS[^\n]*/)[0]}`);
    if (definition !== null) {
      assert.equal(fs.readFileSync(path.join(temp, 'owner/schedules/fixture.json'), 'utf8'), definition);
      assert.ok(!fs.existsSync(path.join(temp, 'data/schedule-state.json')));
    }
    assert.match(output, /REWORK_ZERO_AUTONOMOUS_SEND/);
    assert.doesNotMatch(output, /REWORK_CASE_FAIL|REWORK_LIFECYCLE_FAIL|uncaughtException|unhandledRejection/);
    if (scenario.startsWith('receipt-')) assert.match(output, /\[migration-receipt\] ENOSPC; outcome unknown/);
    if (scenario === 'receipt-completion') assert.doesNotMatch(output, /\[claude\]/);
    if (scenario === 'owner-group') {
      const sessions = JSON.parse(fs.readFileSync(path.join(temp, 'data', 'sessions.json'), 'utf8'));
      assert.equal(sessions.oc_mockdm00000000001, 'codex-native-thread');
      assert.ok(!Object.keys(sessions).some(key => key.startsWith('guest:')));
    }
    return output;
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}

for (const chatType of ['p2p', 'group']) {
  for (const flag of [undefined, 'false', 'true']) {
    test(`full entry preserves guest default gate: chat=${chatType} ALLOW_NON_OWNER=${flag ?? 'unset'}`, () => {
      runScenario('access', { MOCK_CHAT_TYPE: chatType, ...(flag === undefined ? {} : { ALLOW_NON_OWNER: flag }) });
    });
  }
}
for (const phase of ['arrival', 'completion', 'failure']) {
  test(`full entry contains ${phase} receipt ENOSPC without replay or extra response`, () => runScenario(`receipt-${phase}`));
}
for (const feishuTools of ['true', 'false']) {
  test(`full owner group preserves target workspace/session and Feishu toggle=${feishuTools}`, () => runScenario('owner-group', { MOCK_CHAT_TYPE: 'group', FEISHU_TOOLS: feishuTools }));
}

test('owner group /tasks restores metadata view; approval remains DM-only and schedules stay paused', () => runScenario('owner-group-tasks', { MOCK_CHAT_TYPE: 'group', FEISHU_TOOLS: 'true' }));
