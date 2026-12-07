import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_TAIL = 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const paths = new Map();

// Rollouts live at sessions/YYYY/MM/DD. Limit both depth and directory entries;
// no arbitrary recursive crawl, symlink traversal, or rollout contents search.
function findRollout(root, sid) {
  let remaining = 20000;
  function visit(dir, depth) {
    const handle = fs.opendirSync(dir);
    try {
      let entry;
      while (remaining-- > 0 && (entry = handle.readSync())) {
        const candidate = path.join(dir, entry.name);
        if (entry.isFile() && entry.name.startsWith('rollout-') && entry.name.endsWith(`-${sid}.jsonl`)) return candidate;
        if (entry.isDirectory() && depth < 3 && /^\d{2,4}$/.test(entry.name)) {
          const found = visit(candidate, depth + 1);
          if (found) return found;
        }
      }
    } finally { handle.closeSync(); }
    return null;
  }
  return visit(root, 0);
}

/** Read precise last-request occupancy; aggregate turn/session usage is never used. */
export function readCodexContext(sid, codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')) {
  if (typeof sid !== 'string' || !UUID.test(sid)) return null;
  const root = path.join(codexHome, 'sessions');
  const key = `${root}\0${sid}`;
  let fd;
  try {
    let file = paths.get(key);
    if (file && !fs.existsSync(file)) { paths.delete(key); file = null; }
    file ||= findRollout(root, sid);
    if (!file) return null;
    if (paths.size >= 256) paths.delete(paths.keys().next().value);
    paths.set(key, file);
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return null;
    const start = Math.max(0, stat.size - MAX_TAIL);
    const buffer = Buffer.alloc(Math.min(stat.size, MAX_TAIL));
    const count = fs.readSync(fd, buffer, 0, buffer.length, start);
    let text = buffer.subarray(0, count).toString('utf8');
    if (start > 0) text = text.slice(text.indexOf('\n') + 1);
    const lines = text.trimEnd().split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].trim()) continue;
      const event = JSON.parse(lines[i]);
      if (event.type !== 'event_msg' || event.payload?.type !== 'token_count') continue;
      const info = event.payload.info;
      const last = info?.last_token_usage;
      const window = info?.model_context_window;
      const validCount = n => Number.isSafeInteger(n) && n >= 0;
      if (!last || !validCount(last.input_tokens) || !validCount(last.output_tokens)
        || !Number.isSafeInteger(window) || window <= 0) return null;
      const tokens = last.input_tokens + last.output_tokens;
      return Number.isSafeInteger(tokens) ? { tokens, modelContextWindow: window } : null;
    }
  } catch { /* Missing, malformed, or unreadable telemetry cannot justify recycling. */ }
  finally { if (fd !== undefined) fs.closeSync(fd); }
  return null;
}
