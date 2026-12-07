// Test-only transport boundary. Nothing in this module permits a real socket.
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import http2 from 'node:http2';
import net from 'node:net';
import tls from 'node:tls';
import dns from 'node:dns';
import dgram from 'node:dgram';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';

const marker = Symbol.for('migration.test.networkGuard');
if (!globalThis[marker]) {
  const state = { mocked: [], blocked: [], allowedRealNetwork: 0 };
  globalThis[marker] = state;
  const deny = transport => {
    state.blocked.push(transport);
    throw Object.assign(new Error(`test network blocked: ${transport}`), { code: 'TEST_NETWORK_BLOCKED' });
  };
  for (const module of [http, https]) for (const name of ['request', 'get']) module[name] = () => deny(`${module === http ? 'http' : 'https'}.${name}`);
  http2.connect = () => deny('http2.connect');
  net.connect = net.createConnection = () => deny('net.connect');
  net.Socket.prototype.connect = () => deny('net.Socket.connect');
  net.Server.prototype.listen = () => deny('net.Server.listen');
  tls.connect = () => deny('tls.connect');
  dgram.Socket.prototype.send = () => deny('dgram.send');
  dgram.Socket.prototype.connect = () => deny('dgram.connect');
  dgram.Socket.prototype.bind = () => deny('dgram.bind');
  for (const name of ['lookup', 'lookupService', 'resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveCname', 'resolveMx', 'resolveNaptr', 'resolveNs', 'resolvePtr', 'resolveSoa', 'resolveSrv', 'resolveTxt', 'reverse']) {
    if (typeof dns[name] === 'function') dns[name] = () => deny(`dns.${name}`);
    if (typeof dns.promises[name] === 'function') dns.promises[name] = async () => deny(`dns.promises.${name}`);
    if (typeof dns.Resolver.prototype[name] === 'function') dns.Resolver.prototype[name] = () => deny(`dns.Resolver.${name}`);
    if (typeof dns.promises.Resolver.prototype[name] === 'function') dns.promises.Resolver.prototype[name] = async () => deny(`dns.promises.Resolver.${name}`);
  }
  globalThis.fetch = async (input, init = {}) => {
    const base = process.env.FEISHU_DOMAIN === 'lark' ? 'https://open.larksuite.com/open-apis' : 'https://open.feishu.cn/open-apis';
    const auth = `${base}/auth/v3/tenant_access_token/internal`;
    const scopes = `${base}/application/v6/scopes`;
    if (process.env.NETWORK_EXPECT_SCOPE === '1' && input === auth && state.mocked.length === 0) {
      assert.equal(init.method, 'POST');
      assert.deepEqual(JSON.parse(init.body), { app_id: 'cli_mock0000000000', app_secret: 'mock-only-not-a-credential' });
      state.mocked.push('auth');
      return Response.json({ code: 0, tenant_access_token: 'mock-only-scope-token' });
    }
    if (process.env.NETWORK_EXPECT_SCOPE === '1' && input === scopes && state.mocked.join(',') === 'auth') {
      assert.equal(init.method ?? 'GET', 'GET');
      assert.equal(init.headers.Authorization, 'Bearer mock-only-scope-token');
      state.mocked.push('scopes');
      return Response.json({ code: 0, data: { scopes: ['docx:document', 'docx:document:readonly', 'wiki:wiki:readonly', 'bitable:app', 'bitable:app:readonly', 'sheets:spreadsheet', 'sheets:spreadsheet:readonly'].map(scope_name => ({ scope_name, grant_status: 1 })) } });
    }
    return deny('fetch.unexpected');
  };

  // Stdio test fixtures rebuild env and some deliberately strip NODE_OPTIONS.
  // Carry the preload in Node argv as well. Non-Node children remain covered by
  // the verifier's inherited OS network-deny sandbox.
  const preload = fileURLToPath(import.meta.url);
  const inject = (command, args) => {
    const result = [...(args || [])];
    const node = /(?:^|\/)node(?:\.exe)?$/.test(String(command)) ? -1 : result.findIndex(arg => arg === process.execPath);
    if (node >= -1 && (node !== -1 || /(?:^|\/)node(?:\.exe)?$/.test(String(command)))) result.splice(node + 1, 0, '--import', preload);
    return result;
  };
  for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
    const original = childProcess[name];
    childProcess[name] = function (command, args, ...rest) {
      return Array.isArray(args) ? original.call(this, command, inject(command, args), ...rest) : original.call(this, command, inject(command, []), args, ...rest);
    };
  }
  const fork = childProcess.fork;
  childProcess.fork = function (file, args, options) {
    if (!Array.isArray(args)) { options = args; args = []; }
    return fork.call(this, file, args, { ...options, execArgv: ['--import', preload, ...(options?.execArgv ?? process.execArgv)] });
  };
  syncBuiltinESMExports();
  let checked = false;
  const finish = () => {
    if (checked) return process.exitCode === 98;
    checked = true;
    const expected = process.env.NETWORK_EXPECT_SCOPE === '1' ? ['auth', 'scopes'] : [];
    const blocked = Number(process.env.NETWORK_EXPECT_BLOCKED || 0);
    const ok = JSON.stringify(state.mocked) === JSON.stringify(expected) && state.blocked.length === blocked && state.allowedRealNetwork === 0;
    console.error(`${ok ? 'NETWORK_GUARD_PASS' : 'NETWORK_GUARD_FAIL'} mocked=${state.mocked.join(',') || 'none'} blocked=${state.blocked.length} allowed_real=0`);
    if (!ok) process.exitCode = 98;
    return !ok;
  };
  const exit = process.exit.bind(process);
  process.exit = code => exit(finish() ? 98 : code);
  process.on('exit', finish);
}
