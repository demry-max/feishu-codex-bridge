import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const entry = new URL('../src/index.js', import.meta.url);
const fixture = new URL('./support/entry-switches-fixture.mjs', import.meta.url);
const mockLoader = new URL('./migration/mock-loader.mjs', import.meta.url);
const networkGuard = new URL('./migration/network-guard.mjs', import.meta.url);

function runScenario(t, scenario, expected, env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-entry-switches-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [
    '--import', fileURLToPath(networkGuard), '--loader', mockLoader.href, '--loader', fixture.href,
    '--input-type=module', '-e', `
      try {
        const { verify } = await import(process.argv[1]);
        await import(process.argv[2]);
        await verify(process.argv[3], JSON.parse(process.argv[4]));
        console.log('ENTRY_SWITCHES_PASS');
        process.emit('SIGTERM');
      } catch (error) {
        console.error(error);
        process.exit(1);
      }
    `,
    fixture.href, entry.href, scenario, JSON.stringify(expected),
  ], {
    cwd: dir,
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      DATA_DIR: path.join(dir, 'data'),
      WORKSPACE_DIR: path.join(dir, 'owner'),
      GUEST_WORKSPACE_DIR: path.join(dir, 'guest'),
      CODEX_HOME: path.join(dir, 'codex'),
      BRIDGE_APPROVAL_KEY_FILE: path.join(dir, 'approval-key'),
      FEISHU_APP_ID: 'cli_mock0000000000',
      FEISHU_APP_SECRET: 'mock-only-not-a-credential',
      OWNER_OPEN_ID: 'ou_mockowner',
      FEISHU_TOOLS: 'false',
      PROGRESS_MIN_INTERVAL_MS: '0',
      ...env,
    },
    encoding: 'utf8',
    timeout: 6000,
  });
  if (result.error) throw result.error;
  const output = result.stdout + result.stderr;
  assert.equal(result.status, 143, output);
  assert.match(output, /^ENTRY_SWITCHES_PASS$/m);
  assert.match(output, /NETWORK_GUARD_PASS mocked=none blocked=0 allowed_real=0/);
  assert.doesNotMatch(output, /NETWORK_GUARD_FAIL|uncaughtException|unhandledRejection/);
}

for (const setting of [undefined, 'false', 'true']) {
  test(`ordinary chat with ENABLE_PROGRESS_UPDATES=${setting}`, (t) => {
    runScenario(t, 'progress', { enabled: setting === 'true' },
      setting === undefined ? {} : { ENABLE_PROGRESS_UPDATES: setting });
  });
}

test('owner DM /model lists the Codex usage examples', (t) => {
  runScenario(t, 'model', {}, {});
});

test('busy owner DM with queue and auto redirect unset', (t) => {
  runScenario(t, 'busy', { queued: false, cancelled: false, chatType: 'p2p' }, {});
});

for (const queue of [false, true]) {
  for (const redirect of [false, true]) {
    test(`busy owner DM with queue=${queue} and auto redirect=${redirect}`, (t) => {
      runScenario(t, 'busy', { queued: queue, cancelled: !queue && redirect, chatType: 'p2p' }, {
        OWNER_MESSAGE_QUEUE: String(queue),
        AUTO_REDIRECT_WHEN_BUSY: String(redirect),
      });
    });
  }
}

test('busy owner group chat redirects even when the DM queue is enabled', (t) => {
  runScenario(t, 'busy', { queued: false, cancelled: true, chatType: 'group' }, {
    OWNER_MESSAGE_QUEUE: 'true', AUTO_REDIRECT_WHEN_BUSY: 'yes',
  });
});

for (const model of [undefined, 'gpt-5.6-astra']) {
  test(`paused scheduling retains DIAG_MODEL=${model} in the diagnostic adapter`, (t) => {
    runScenario(t, 'diagnosis', { model: model ?? 'gpt-5.6-sol' }, {
      CODEX_DIAG_MODEL: 'candidate-diagnostic-model',
      ...(model === undefined ? {} : { DIAG_MODEL: model }),
    });
  });
}
