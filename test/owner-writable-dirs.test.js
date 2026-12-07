import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const moduleUrl = new URL('../src/codex.js', import.meta.url).href;
const credentialDir = path.join(os.homedir(), 'Library', 'Application Support', 'lark-cli');

function buildWithConfig(value) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-write-roots-'));
  try {
    return spawnSync(process.execPath, ['--input-type=module', '-e', `
    const { buildCodexArgs } = await import(${JSON.stringify(moduleUrl)});
    console.log(JSON.stringify({
      owner: buildCodexArgs(null, true),
      resumedOwner: buildCodexArgs('existing-thread', true),
      guest: buildCodexArgs(null, false),
      resumedGuest: buildCodexArgs('guest-thread', false),
    }));
  `], {
    encoding: 'utf8',
    env: {
      ...process.env,
      CODEX_OWNER_WRITABLE_DIRS: value,
      WORKSPACE_DIR: path.join(root, 'owner'),
      GUEST_WORKSPACE_DIR: path.join(root, 'guest'),
      DATA_DIR: path.join(root, 'data'),
    },
  });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('allows configured credential storage for owner new and resumed calls only', () => {
  const result = buildWithConfig(JSON.stringify([credentialDir]));
  assert.equal(result.status, 0, result.stderr);
  const args = JSON.parse(result.stdout);
  for (const ownerArgs of [args.owner, args.resumedOwner]) {
    const flag = ownerArgs.indexOf('--add-dir');
    assert.ok(flag >= 0, 'owner must be able to persist refreshed credentials');
    assert.equal(ownerArgs[flag + 1], credentialDir, 'spaces remain in one argument');
    assert.equal(ownerArgs[ownerArgs.indexOf('--sandbox') + 1], 'workspace-write');
    if (ownerArgs.includes('resume')) assert.ok(flag < ownerArgs.indexOf('resume'));
  }
  for (const guestArgs of [args.guest, args.resumedGuest]) {
    assert.equal(guestArgs.includes('--add-dir'), false);
    assert.equal(guestArgs.includes(credentialDir), false);
    assert.equal(guestArgs[guestArgs.indexOf('--sandbox') + 1], 'read-only');
  }
});

test('does not add writable directories when not configured', () => {
  const result = buildWithConfig('');
  assert.equal(result.status, 0, result.stderr);
  for (const args of Object.values(JSON.parse(result.stdout))) {
    assert.equal(args.includes('--add-dir'), false);
  }
});

test('rejects malformed or relative writable directory configuration', () => {
  for (const value of ['not-json', '"/tmp"', '[null]', '["relative/path"]', '[""]', JSON.stringify(['/tmp/\0invalid'])]) {
    const result = buildWithConfig(value);
    assert.notEqual(result.status, 0, `must reject ${value}`);
    assert.match(result.stderr, /CODEX_OWNER_WRITABLE_DIRS/);
  }
});
