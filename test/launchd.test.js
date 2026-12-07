import os from 'node:os';
// 开机自启（行为断言）。2026-09-13 安装反馈 P1：plist 模板要手改 5 处占位符，
// PATH 还硬编码了 Homebrew 路径——而 codex.js 注释里作者自己就踩过「launchd 的 PATH
// 排在前面的是另一份 codex」。已知的坑，模板却没消除它。现在由脚本用 process.execPath、
// 仓库目录和 which codex 的结果生成 plist，不再手改。
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const { buildPlist, defaultLabel, resolveCodexDir } = await import('../src/launchd.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('buildPlist（纯函数）', () => {
  const base = {
    label: 'com.tester.feishu-codex-bridge',
    node: '/Users/tester/.local/node/bin/node',
    root: '/Users/tester/feishu & codex <bridge>',
    home: '/Users/tester',
    codexDir: '/Users/tester/.npm-global/bin',
  };

  test('用真实 node 路径与仓库目录，不留占位符', () => {
    const xml = buildPlist(base);
    assert.ok(!/ABSOLUTE|USERNAME/.test(xml), '模板占位符不能残留');
    assert.match(xml, /<string>\/Users\/tester\/\.local\/node\/bin\/node<\/string>\s*<string>src\/index\.js<\/string>/);
    assert.match(xml, /<key>Label<\/key><string>com\.tester\.feishu-codex-bridge<\/string>/);
  });

  test('PATH 把 node 目录与 codex 所在目录排在最前，避免 launchd 用到另一份 codex', () => {
    const xml = buildPlist(base);
    const m = xml.match(/<key>PATH<\/key><string>([^<]+)<\/string>/);
    assert.ok(m, 'plist 里要有 PATH');
    const parts = m[1].split(':');
    assert.equal(parts[0], '/Users/tester/.local/node/bin');
    assert.equal(parts[1], '/Users/tester/.npm-global/bin');
    assert.ok(parts.includes('/usr/bin') && parts.includes('/bin'));
    assert.ok(!parts.includes('/opt/homebrew/bin') || parts.indexOf('/opt/homebrew/bin') > 1, 'Homebrew 不能排在实际安装之前');
  });

  test('路径里的 & < > 做 XML 转义（工作目录含特殊字符时 plist 才解析得了）', () => {
    const xml = buildPlist(base);
    assert.match(xml, /feishu &amp; codex &lt;bridge&gt;/);
    assert.ok(!xml.includes('feishu & codex <bridge>'));
  });

  test('日志落 ~/Library/Logs/<label>.log，RunAtLoad/KeepAlive 开启', () => {
    const xml = buildPlist(base);
    assert.match(xml, /\/Users\/tester\/Library\/Logs\/com\.tester\.feishu-codex-bridge\.log/);
    assert.match(xml, /<key>RunAtLoad<\/key><true\/>/);
    assert.match(xml, /<key>KeepAlive<\/key><true\/>/);
  });

  test('找不到 codex 时 PATH 仍然合法（不含空段）', () => {
    const xml = buildPlist({ ...base, codexDir: null });
    const p = xml.match(/<key>PATH<\/key><string>([^<]+)<\/string>/)[1];
    assert.ok(!p.split(':').includes(''), p);
  });

  test('默认 label 带当前用户名，LAUNCHD_LABEL 可覆盖', () => {
    assert.match(defaultLabel({ USER: 'alice' }), /^com\.alice\.feishu-codex-bridge$/);
    assert.equal(defaultLabel({ USER: 'alice', LAUNCHD_LABEL: 'com.x.y' }), 'com.x.y');
    assert.match(defaultLabel({ USER: 'we ird!' }), /^com\.[a-z0-9-]+\.feishu-codex-bridge$/, '用户名要清洗成合法 label');
  });
});

describe('install-service 脚本（真跑 --dry-run）', () => {
  test('--dry-run 打印 plist，用的是当前 node 与本仓库目录，不写 LaunchAgents', () => {
    const r = spawnSync(process.execPath, ['scripts/install-service.js', '--dry-run'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, LAUNCHD_LABEL: 'com.dryrun.test' } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /<plist/);
    assert.ok(r.stdout.includes(process.execPath), '要用实际运行的 node');
    assert.ok(r.stdout.includes(ROOT.replace(/&/g, '&amp;')), '要用本仓库目录');
    assert.ok(!fs.existsSync(path.join(process.env.HOME, 'Library', 'LaunchAgents', 'com.dryrun.test.plist')));
  });

  test('非 macOS 上明确拒绝并指向 Windows 脚本（源码断言）', () => {
    const src = fs.readFileSync(path.join(ROOT, 'scripts', 'install-service.js'), 'utf8');
    assert.match(src, /darwin/);
    assert.match(src, /install-startup\.ps1/);
  });

  test('package.json 暴露 install-service / uninstall-service', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.ok(pkg.scripts['install-service']);
    assert.ok(pkg.scripts['uninstall-service']);
  });
});

test('Codex service preserves existing environment and logs', () => {
  const xml = buildPlist({ label: defaultLabel({ USER: 'demrycheng' }), node: '/node/bin/node', root: '/bridge', home: '/home', existing: {
    EnvironmentVariables: { PATH: '/local/lark/bin:/usr/bin', CODEX_BIN: '/Applications/Codex.app/Contents/Resources/codex', LARKSUITE_CLI_CONFIG_DIR: '/lark/config', CUSTOM: 'a&b' },
    StandardOutPath: '/logs/out', StandardErrorPath: '/logs/err',
  } });
  assert.match(xml, /com.demrycheng.feishu-codex-bridge/);
  assert.equal(xml.match(/<key>PATH<\/key><string>([^<]+)<\/string>/)[1].split(':')[0], '/local/lark/bin');
  assert.match(xml, /<key>CODEX_BIN<\/key><string>\/Applications\/Codex.app\/Contents\/Resources\/codex<\/string>/);
  assert.match(xml, /<key>LARKSUITE_CLI_CONFIG_DIR<\/key><string>\/lark\/config<\/string>/);
  assert.match(xml, /a&amp;b/);
  assert.match(xml, /<key>StandardOutPath<\/key><string>\/logs\/out<\/string>/);
  assert.match(xml, /<key>StandardErrorPath<\/key><string>\/logs\/err<\/string>/);
});
test('explicit missing CODEX_BIN never falls back to another CLI', () => {
  assert.equal(resolveCodexDir('/nonexistent/codex'), null);
  assert.equal(resolveCodexDir(process.execPath), path.dirname(process.execPath));
});
test('uninstall dry-run preserves plist and does not invoke launchctl', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'service-test-'));
  const label = 'com.test.feishu-codex-bridge';
  const target = path.join(home, 'Library', 'LaunchAgents', `${label}.plist`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, 'sentinel');
  const marker = path.join(home, 'launchctl-called');
  fs.writeFileSync(path.join(home, 'launchctl'), `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
  const r = spawnSync(process.execPath, ['scripts/uninstall-service.js', '--dry-run'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, HOME: home, LAUNCHD_LABEL: label, PATH: home } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(target, 'utf8'), 'sentinel');
  assert.equal(fs.existsSync(marker), false);
  fs.rmSync(home, { recursive: true, force: true });
});
test('install dry-run preserves existing target environment and logs without writes or launchctl', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'service-install-'));
  const label = 'com.test.feishu-codex-bridge';
  const target = path.join(home, 'Library', 'LaunchAgents', `${label}.plist`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const original = buildPlist({ label, node: process.execPath, root: '/old', home, existing: {
    EnvironmentVariables: { CODEX_BIN: process.execPath, PATH: '/special/lark/bin', LARKSUITE_CLI_CONFIG_DIR: '/special/config' },
    StandardOutPath: '/special/out.log', StandardErrorPath: '/special/err.log',
  } });
  fs.writeFileSync(target, original);
  const marker = path.join(home, 'launchctl-called');
  fs.writeFileSync(path.join(home, 'launchctl'), `#!/bin/sh\n/usr/bin/touch '${marker}'\n`, { mode: 0o755 });
  const r = spawnSync(process.execPath, ['scripts/install-service.js', '--dry-run'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, HOME: home, LAUNCHD_LABEL: label, PATH: home } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.match(/<key>PATH<\/key><string>([^<]+)<\/string>/)[1].split(':')[0], '/special/lark/bin');
  assert.match(r.stdout, /\/special\/config/);
  assert.match(r.stdout, /\/special\/out.log/);
  assert.match(r.stdout, /\/special\/err.log/);
  assert.ok(r.stdout.includes(process.execPath));
  assert.equal(fs.readFileSync(target, 'utf8'), original);
  assert.equal(fs.existsSync(marker), false);
  fs.rmSync(home, { recursive: true, force: true });
});
