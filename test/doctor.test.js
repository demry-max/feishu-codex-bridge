// 安装体检 npm run doctor（行为断言）。2026-09-13 安装反馈：全新机器上 9 处要人工介入，
// 其中 OWNER_OPEN_ID 补写、workspace 目录可以全自动；Node/npm/登录/scope 至少要明确提示。
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const { checkNode, checkNpm, checkEnvFile, parseAuthStatus } = await import('../src/doctor.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'doc-'));

describe('单项检查（纯函数）', () => {
  test('Node < 18 判失败并给出免 sudo 的安装命令（按平台）', () => {
    const r = checkNode('v16.20.0', 'darwin', 'arm64');
    assert.equal(r.ok, false);
    assert.match(r.fix, /nodejs\.org\/dist/);
    assert.match(r.fix, /darwin-arm64/);
    assert.ok(!/sudo/.test(r.fix));
    assert.equal(checkNode('v18.0.0', 'darwin', 'arm64').ok, true);
    assert.equal(checkNode('v24.21.0', 'linux', 'x64').ok, true);
  });

  test('npm ≥ 11 时说明 install-scripts 警告是预期的，不是安装失败', () => {
    const r = checkNpm('11.4.0');
    assert.equal(r.ok, true);
    assert.match(r.note, /install-scripts/);
    assert.equal(checkNpm('10.9.0').note, null);
  });

  test('.env 缺必填项时逐项列出', () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, '.env'), 'FEISHU_APP_ID=cli_x\nFEISHU_APP_SECRET=\n');
    const r = checkEnvFile(dir);
    assert.equal(r.ok, false);
    assert.deepEqual(r.missing, ['FEISHU_APP_SECRET', 'OWNER_OPEN_ID']);
  });

  test('.env 不存在时判失败并提示 register', () => {
    const r = checkEnvFile(tmpDir());
    assert.equal(r.ok, false);
    assert.match(r.fix, /register/);
  });

  test('OWNER_OPEN_ID 为空但 data/owner.json 有值时自动补进 .env', () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, '.env'), 'FEISHU_APP_ID=cli_x\nFEISHU_APP_SECRET=s\nOWNER_OPEN_ID=\n');
    fs.mkdirSync(path.join(dir, 'data'));
    fs.writeFileSync(path.join(dir, 'data', 'owner.json'), JSON.stringify({ open_id: 'ou_from_json' }));
    const r = checkEnvFile(dir);
    assert.equal(r.ok, true);
    assert.equal(r.autofilled, 'ou_from_json');
    assert.match(fs.readFileSync(path.join(dir, '.env'), 'utf8'), /^OWNER_OPEN_ID=ou_from_json$/m);
  });

  test('Codex login status accepts stderr success and rejects nonzero success text', () => {
    assert.equal(parseAuthStatus('', 'Logged in using ChatGPT', 0).loggedIn, true);
    assert.equal(parseAuthStatus('Logged in using an API key', '', 0).loggedIn, true);
    assert.equal(parseAuthStatus('', 'Not logged in', 1).loggedIn, false);
    assert.equal(parseAuthStatus('Logged in using ChatGPT', '', 1).loggedIn, null);
    assert.equal(parseAuthStatus('garbage', '', 1).loggedIn, null);
  });
  test('DATA_DIR is honored and quoted empty env values are missing', () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, '.env'), 'FEISHU_APP_ID=cli_x\nFEISHU_APP_SECRET=s\nOWNER_OPEN_ID=""\nDATA_DIR=custom\n');
    fs.mkdirSync(path.join(dir, 'custom'));
    fs.writeFileSync(path.join(dir, 'custom', 'owner.json'), JSON.stringify({ open_id: 'ou_custom' }));
    assert.equal(checkEnvFile(dir, {}).autofilled, 'ou_custom');
  });
});

describe('scripts/doctor.js（真跑）', () => {
  test('在本仓库上跑得通，输出含每个检查项，退出码反映结果', () => {
    const dir = tmpDir();
    const r = spawnSync(process.execPath, ['scripts/doctor.js', '--no-network'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CODEX_BIN: '/nonexistent/codex-test', WORKSPACE_DIR: path.join(dir, 'owner'), GUEST_WORKSPACE_DIR: path.join(dir, 'guest'), DATA_DIR: path.join(dir, 'data') } });
    assert.ok(fs.existsSync(path.join(dir, 'owner', 'memory', 'journal')));
    assert.ok([0, 1].includes(r.status), r.stderr);
    for (const k of ['Node', 'npm', 'codex', '.env', '工作区']) assert.ok(r.stdout.includes(k), `缺检查项 ${k}\n${r.stdout}`);
  });
  test('package.json 暴露 doctor', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.ok(pkg.scripts.doctor);
  });
});
