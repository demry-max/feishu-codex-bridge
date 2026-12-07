import test from 'node:test';
import assert from 'node:assert/strict';
import * as runtime from '../src/codex.js';

test('routing exposes deterministic command and natural-language triggers', () => {
  assert.deepEqual(runtime.routeTurn('/do build it'), { lane: 'exec', prompt: 'build it' });
  assert.equal(runtime.routeTurn('执行吧').lane, 'exec');
  for (const text of ['执行力', 'google', '/donut']) assert.equal(runtime.routeTurn(text).lane, 'chat');
  assert.ok(runtime.DEFAULT_EXEC_TRIGGERS.includes('/exec'));
});

test('lane models, scheduled defaults, aliases, overrides and disabled execution', () => {
  runtime.setRuntimeConfig({ model: 'astra', effort: 'high', execModel: 'sol', execEffort: 'low' }, { persist: false });
  assert.equal(runtime.getRuntimeConfig().model, 'gpt-6-astra');
  assert.equal(runtime.getRuntimeConfig().execModel, 'gpt-5.6-sol');
  assert.equal(runtime.buildCodexInvocation('chat', true).model, 'gpt-6-astra');
  const exec = runtime.buildCodexInvocation('chat', true, ['image.png'], { lane: 'exec', resumeId: 'thread-1' });
  assert.equal(exec.model, 'gpt-5.6-sol');
  assert.equal(exec.effort, 'low');
  assert.ok(exec.args.includes('resume'));
  assert.ok(exec.args.includes('image.png'));
  assert.equal(runtime.buildCodexInvocation('sched:weekly', true, [], { resumeId: 'stale' }).args.includes('resume'), false);
  assert.equal(runtime.buildCodexInvocation('sched:weekly', true).lane, 'exec');
  const override = runtime.buildCodexInvocation('sched:weekly', true, [], { model: 'terra', effort: 'medium' });
  assert.equal(override.model, 'gpt-5.6-terra');
  assert.equal(override.effort, 'medium');
  assert.equal(runtime.buildCodexInvocation('sched:weekly', true, [], { lane: 'chat' }).lane, 'chat');
  runtime.setRuntimeConfig({ execModel: 'off' }, { persist: false });
  assert.equal(runtime.buildCodexInvocation('chat', true, [], { lane: 'exec' }).model, 'gpt-6-astra');
});

test('execution settings validate atomically and invalid overrides fall back', () => {
  runtime.setRuntimeConfig({ model: 'astra', effort: 'high', execModel: 'sol', execEffort: 'medium' }, { persist: false });
  assert.throws(() => runtime.setRuntimeConfig({ model: 'terra', execEffort: 'invalid' }, { persist: false }));
  assert.equal(runtime.getRuntimeConfig().model, 'gpt-6-astra');
  const call = runtime.buildCodexInvocation('chat', true, [], { lane: 'exec', model: '--bad value', effort: 'invalid' });
  assert.equal(call.model, 'gpt-5.6-sol');
  assert.equal(call.effort, 'medium');
});

test('owner MCP receives only credential variable names, never values or guest grants', () => {
  const oldSecret = process.env.FEISHU_APP_SECRET;
  const oldDir = process.env.LARKSUITE_CLI_CONFIG_DIR;
  process.env.FEISHU_APP_SECRET = 'fixture-secret-do-not-place-in-argv';
  process.env.LARKSUITE_CLI_CONFIG_DIR = '/fixture/private-profile';
  try {
    const owner = runtime.buildCodexArgs(null, true, [], { feishuTools: true });
    assert.ok(owner.some(arg => arg.includes('LARKSUITE_CLI_CONFIG_DIR')));
    assert.ok(!owner.some(arg => arg.includes(process.env.FEISHU_APP_SECRET) || arg.includes(process.env.LARKSUITE_CLI_CONFIG_DIR)));
    const guest = runtime.buildCodexArgs(null, false, [], { feishuTools: true });
    assert.ok(!guest.some(arg => /mcp_servers.feishu|LARKSUITE_CLI_CONFIG_DIR|--add-dir/.test(arg)));
  } finally {
    if (oldSecret === undefined) delete process.env.FEISHU_APP_SECRET;
    else process.env.FEISHU_APP_SECRET = oldSecret;
    if (oldDir === undefined) delete process.env.LARKSUITE_CLI_CONFIG_DIR;
    else process.env.LARKSUITE_CLI_CONFIG_DIR = oldDir;
  }
});
