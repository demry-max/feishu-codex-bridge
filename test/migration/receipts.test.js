import test from 'node:test';
import assert from 'node:assert/strict';
import { createMigrationReceipts } from '../../src/migration-receipts.js';
import { createOwnerMessageQueue } from '../../src/message-queue.js';

test('arrival/completion/failure/drain receipt ENOSPC stays unknown and never throws', () => {
  for (const [reason, state] of [['event-received', 'received-outcome-unknown'], ['turn-and-reply-completed', 'reply-completed'], ['turn-or-reply-failed', 'outcome-unknown'], ['draining', 'seen-not-executed']]) {
    const logs = [];
    const receipts = createMigrationReceipts({ file: '/synthetic', append: () => { throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); }, log: x => logs.push(x) });
    assert.equal(receipts.record([{ messageId: 'om_example', key: 'chat' }], reason, state), false);
    assert.deepEqual(receipts.health(), { writable: false, pending: 1, unresolved: 1, overflow: 0 });
    assert.match(receipts.statusLine(), /待人工核对，自动回放关闭/);
    assert.match(logs[0], /ENOSPC; outcome unknown/);
  }
});

test('storage recovery persists uncertainty rather than inventing completion or replaying', () => {
  let fail = true; const writes = [];
  const receipts = createMigrationReceipts({ file: '/synthetic', append: (file, text) => { if (fail) throw new Error('io'); writes.push(text); }, log: () => {} });
  assert.equal(receipts.record([{ messageId: 'om_completed', key: 'chat' }], 'turn-and-reply-completed', 'reply-completed'), false);
  fail = false;
  assert.equal(receipts.record([{ messageId: 'om_new', key: 'chat' }], 'event-received', 'received-outcome-unknown'), true);
  const [old, current] = writes[0].trim().split('\n').map(JSON.parse);
  assert.equal(old.state, 'outcome-unknown'); assert.equal(old.requested_state, 'reply-completed');
  assert.equal(old.reconciliation, 'operator-only-no-replay'); assert.equal(current.state, 'received-outcome-unknown');
  assert.deepEqual(receipts.health(), { writable: true, pending: 0, unresolved: 1, overflow: 0 });
});

test('queue shutdown records ENOSPC without notifying or starting any business turn', async () => {
  let actions = 0; let draining = false;
  const receipts = createMigrationReceipts({ file: '/synthetic', append: () => { throw new Error('io'); }, log: () => {} });
  const queue = createOwnerMessageQueue({ enabled: true, shutdownNotify: false, onUnprocessed: entries => receipts.record(entries, 'shutdown-queue'), isDraining: () => draining, startTurn: () => actions++, reply: () => actions++, react: async () => true });
  queue.turnStarted('chat');
  await queue.offer('chat', { message: { message_id: 'om_queued' }, text: 'synthetic', seq: 1 });
  draining = true;
  assert.equal(queue.flushForShutdown(), 1); queue.turnEnded('chat');
  assert.equal(actions, 0); assert.equal(receipts.health().pending, 1); assert.equal(queue.size('chat'), 0);
});

test('bounded unknown ledger reports overflow even when diagnostic sink fails', () => {
  const receipts = createMigrationReceipts({ file: '/synthetic', maxPending: 1, append: () => { throw new Error('io'); }, log: () => { throw new Error('log failure'); } });
  assert.equal(receipts.record([{ messageId: 'a' }, { messageId: 'b' }], 'draining'), false);
  assert.deepEqual(receipts.health(), { writable: false, pending: 1, unresolved: 2, overflow: 1 });
  assert.match(receipts.statusLine(), /超限 1 条/);
});

test('a partial failed append cannot concatenate or hide the recovered unknown fact', () => {
  let disk = ''; let fail = true;
  const receipts = createMigrationReceipts({ file: '/synthetic', append: (file, text) => { if (fail) { disk += text.slice(0, 18); throw new Error('partial write'); } disk += text; }, log: () => {} });
  assert.equal(receipts.record([{ messageId: 'partial' }], 'turn-and-reply-completed', 'reply-completed'), false);
  fail = false;
  assert.equal(receipts.record([{ messageId: 'next' }], 'event-received', 'received-outcome-unknown'), true);
  const readable = disk.split('\n').flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
  assert.equal(readable.length, 2);
  assert.equal(readable[0].message_id, 'partial'); assert.equal(readable[0].state, 'outcome-unknown');
});
