import fs from 'node:fs';

// Receipt failures never initiate a reply or a replay. An unjournaled arrival is
// not accepted for business processing; later failures remain explicitly unknown.
export function createMigrationReceipts({ file, append = fs.appendFileSync, now = () => new Date().toISOString(), log = console.error, maxPending = 1000 }) {
  const pending = [];
  let failed = false;
  let unresolved = 0;
  let overflow = 0;
  const report = (text) => { try { log(text); } catch { /* No error path may throw. */ } };
  const health = () => ({ writable: !failed, pending: pending.length, unresolved, overflow });
  function record(entries, reason, state = 'seen-not-executed') {
    const rows = entries.map(entry => ({ at: now(), state, reason, message_id: entry.messageId, chat_id: entry.key }));
    try {
      // Recovered entries are reconciliation facts only, never a work queue.
      // A failed append may have left a partial trailing line. Start a fresh
      // line so recovered facts remain separately parseable; retain the fragment.
      append(file, '\n' + [...pending, ...rows].map(row => JSON.stringify(row) + '\n').join(''), { mode: 0o600 });
      if (failed) report('[migration-receipt] storage recovered; reconciliation required; automatic replay disabled');
      pending.length = 0;
      failed = false;
      return true;
    } catch (error) {
      failed = true;
      unresolved += rows.length;
      for (const row of rows) {
        const unknown = { ...row, state: 'outcome-unknown', reason: 'receipt-write-failed', requested_state: row.state, original_reason: row.reason, reconciliation: 'operator-only-no-replay' };
        if (pending.length < maxPending) pending.push(unknown);
        else overflow++;
      }
      const code = /^[A-Z0-9_]{1,32}$/.test(error?.code || '') ? error.code : 'IO_ERROR';
      report(`[migration-receipt] ${code}; outcome unknown; pending=${pending.length}; overflow=${overflow}; automatic replay disabled`);
      return false;
    }
  }
  return { record, health, statusLine: () => unresolved ? `\n- 迁移回执：${failed ? '存储异常' : '已恢复存储'}；${unresolved} 条结果待人工核对，自动回放关闭${overflow ? `（内存留痕超限 ${overflow} 条）` : ''}` : '' };
}
