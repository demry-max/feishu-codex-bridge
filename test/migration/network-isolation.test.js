import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const preload = path.join(import.meta.dirname, 'network-guard.mjs');
const sandbox = ['-p', '(version 1)(allow default)(deny network*)'];
const marker = "Symbol.for('migration.test.networkGuard')";
function probe(code, expectedBlocked = 1) {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, NETWORK_EXPECT_BLOCKED: String(expectedBlocked) };
  const result = spawnSync('/usr/bin/sandbox-exec', [...sandbox, process.execPath, '--import', preload, '--input-type=module', '-e', code], { env, encoding: 'utf8', timeout: 5000 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout + result.stderr, new RegExp(`NETWORK_GUARD_PASS mocked=none blocked=${expectedBlocked} allowed_real=0`));
  assert.doesNotMatch(result.stdout + result.stderr, /NETWORK_GUARD_FAIL/);
}
test('unexpected fetch is rejected locally', () => probe(`import assert from 'node:assert/strict'; await assert.rejects(fetch('https://unexpected.invalid'), {code:'TEST_NETWORK_BLOCKED'}); assert.equal(globalThis[${marker}].blocked.length,1);`));
test('HTTP HTTPS TCP TLS DNS UDP transport paths reject before delegate', () => probe(`
 import assert from 'node:assert/strict';
 import http from 'node:http'; import https from 'node:https'; import http2 from 'node:http2'; import net from 'node:net'; import tls from 'node:tls'; import dns from 'node:dns'; import dgram from 'node:dgram';
 const actions = [()=>http.request('http://unexpected.invalid'), ()=>http.get('http://unexpected.invalid'), ()=>https.request('https://unexpected.invalid'), ()=>https.get('https://unexpected.invalid'), ()=>http2.connect('https://unexpected.invalid'), ()=>net.connect(9,'127.0.0.1'), ()=>new net.Socket().connect(9,'127.0.0.1'), ()=>new net.Server().listen(0), ()=>tls.connect(9,'127.0.0.1'), ()=>dns.lookup('unexpected.invalid',()=>{}), ()=>new dns.Resolver().resolve4('unexpected.invalid',()=>{})];
 for(const action of actions) assert.throws(action,{code:'TEST_NETWORK_BLOCKED'});
 await assert.rejects(dns.promises.lookup('unexpected.invalid'),{code:'TEST_NETWORK_BLOCKED'});
 await assert.rejects(new dns.promises.Resolver().resolve4('unexpected.invalid'),{code:'TEST_NETWORK_BLOCKED'});
 const socket=dgram.createSocket('udp4'); for(const action of [()=>socket.send('x',9,'127.0.0.1'),()=>socket.connect(9,'127.0.0.1'),()=>socket.bind(0)]) assert.throws(action,{code:'TEST_NETWORK_BLOCKED'}); socket.close();
 `, 16));
test('rebuilt child env retains preload through Node argv', () => probe(`
 import assert from 'node:assert/strict'; import {spawnSync} from 'node:child_process';
 const code="import assert from 'node:assert/strict'; assert.ok(globalThis[Symbol.for('migration.test.networkGuard')]); await assert.rejects(fetch('https://unexpected.invalid'),{code:'TEST_NETWORK_BLOCKED'});";
 const result=spawnSync(process.execPath,['--input-type=module','-e',code],{env:{PATH:process.env.PATH,HOME:process.env.HOME,NETWORK_EXPECT_BLOCKED:'1'},encoding:'utf8'});
 assert.equal(result.status,0,result.stdout+result.stderr); assert.match(result.stdout+result.stderr,/NETWORK_GUARD_PASS mocked=none blocked=1 allowed_real=0/);
 `, 0));
test('OS inherited deny blocks non-Node socket even after env rebuild', () => probe(`
 import assert from 'node:assert/strict'; import {spawnSync} from 'node:child_process';
 const code="import socket, errno\\ns=socket.socket()\\ntry: s.connect(('127.0.0.1',9))\\nexcept OSError as e:\\n assert e.errno==errno.EPERM,e\\n print('OS_NETWORK_DENY_PASS')\\nelse: raise AssertionError('network not denied')\\nfinally: s.close()";
 const result=spawnSync('/usr/bin/python3',['-c',code],{env:{PATH:process.env.PATH,HOME:process.env.HOME},encoding:'utf8'});
 assert.equal(result.status,0,result.stdout+result.stderr); assert.match(result.stdout,/OS_NETWORK_DENY_PASS/);
 `, 0));

test('guard fails the process for swallowed unexpected calls or a missing expected scope branch', () => {
  for (const [code, extra] of [
    ["await fetch('https://unexpected.invalid').catch(()=>{});", {}],
    ["void 0;", { NETWORK_EXPECT_SCOPE: '1' }],
  ]) {
    const result = spawnSync('/usr/bin/sandbox-exec', [...sandbox, process.execPath, '--import', preload, '--input-type=module', '-e', code], { env: { PATH: process.env.PATH, HOME: process.env.HOME, ...extra }, encoding: 'utf8', timeout: 5000 });
    assert.equal(result.status, 98, result.stdout + result.stderr);
    assert.match(result.stderr, /NETWORK_GUARD_FAIL/);
    assert.doesNotMatch(result.stderr, /NETWORK_GUARD_PASS/);
  }
});
