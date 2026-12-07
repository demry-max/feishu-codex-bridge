import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readCodexContext } from '../src/codex-context.js';
const id = '0199458e-1234-7890-abcd-123456789abc';
const event = (last, window = 1000) => JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 9000000 }, last_token_usage: last, model_context_window: window } } }) + '\n';
function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-context-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, 'sessions', '2026', '09', '16');
  fs.mkdirSync(dir, { recursive: true });
  return { home, file: path.join(dir, `rollout-2026-09-16-${id}.jsonl`) };
}
test('uses latest request input plus output, never cumulative or cached double count', t => {
  const { home, file } = fixture(t);
  fs.writeFileSync(file, event({ input_tokens: 950, output_tokens: 20 }) + event({ input_tokens: 400, cached_input_tokens: 300, output_tokens: 12 }));
  assert.deepEqual(readCodexContext(id, home), { tokens: 412, modelContextWindow: 1000 });
});
test('invalid IDs, absent files and malformed latest telemetry return null', t => {
  const { home, file } = fixture(t);
  assert.equal(readCodexContext('../escape', home), null);
  assert.equal(readCodexContext(id, home), null);
  for (const body of [event(null), event({ input_tokens: -1, output_tokens: 2 }), event({ input_tokens: '10', output_tokens: 2 }), event({ input_tokens: 10, output_tokens: 2 }, 0), event({ input_tokens: 900, output_tokens: 2 }) + event(null)]) {
    fs.writeFileSync(file, body);
    assert.equal(readCodexContext(id, home), null);
  }
});
test('reads only a bounded tail and skips its partial first line', t => {
  const { home, file } = fixture(t);
  fs.writeFileSync(file, 'x'.repeat(2 * 1024 * 1024) + '\n' + event({ input_tokens: 700, output_tokens: 10 }));
  assert.equal(readCodexContext(id, home).tokens, 710);
  fs.writeFileSync(file, event({ input_tokens: 700, output_tokens: 10 }) + 'x'.repeat(2 * 1024 * 1024));
  assert.equal(readCodexContext(id, home), null);
});
test('does not follow rollout symlinks', t => {
  const { home, file } = fixture(t);
  const target = path.join(home, 'other.jsonl');
  fs.writeFileSync(target, event({ input_tokens: 900, output_tokens: 10 }));
  fs.symlinkSync(target, file);
  assert.equal(readCodexContext(id, home), null);
});
