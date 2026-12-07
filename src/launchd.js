// macOS launchd 开机自启：由脚本生成 plist，不再手改 5 处占位符。
//
// 2026-09-13 安装反馈：examples/launchd.example.plist 的 PATH 硬编码了 Homebrew 路径，
// 对 tarball/nvm 装的 Node 不适用；而 codex.js 里作者自己记录过「升级了 shell 里那份 codex，
// launchd 的 PATH 却把另一份排在前面，每条消息报 400」——已知的坑，模板没消除它。
// 新安装优先当前 Node/Codex；更新时保留既有 PATH 顺序，避免遮蔽专用 Lark CLI。
import path from 'node:path';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** 默认 label：com.<用户名>.feishu-codex-bridge；LAUNCHD_LABEL 可整体覆盖 */
export function defaultLabel(env = process.env) {
  if (env.LAUNCHD_LABEL) return env.LAUNCHD_LABEL;
  const user = String(env.USER || 'user').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'user';
  return `com.${user}.feishu-codex-bridge`;
}

/** 解析 shell 里实际会用到的 codex 所在目录；找不到返回 null */
export function resolveCodexDir(bin = process.env.CODEX_BIN || 'codex') {
  if (path.isAbsolute(bin)) {
    try { fs.accessSync(bin, fs.constants.X_OK); return path.dirname(bin); } catch { return null; }
  }
  const r = spawnSync('which', [bin], { encoding: 'utf8', env: process.env });
  const resolved = String(r.stdout ?? '').trim().split('\n')[0];
  return r.status === 0 && resolved ? path.dirname(resolved) : null;
}

/** Read only the selected service; preserve its environment and logging configuration. */
export function readExistingPlist(target) {
  if (!fs.existsSync(target)) return {};
  const result = spawnSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', target], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`Cannot read existing service plist: ${target}`);
  return JSON.parse(result.stdout);
}

/** 纯函数：生成 plist 文本 */
export function buildPlist({ label, node, root, home, codexDir = null, existing = {}, environment = {} }) {
  const vars = { ...environment, ...existing.EnvironmentVariables };
  const runtimeDirs = [path.dirname(node), codexDir];
  const configuredPath = (vars.PATH || '').split(':');
  const pathParts = [
    ...(existing.EnvironmentVariables?.PATH
      ? [...configuredPath, ...runtimeDirs]
      : [...runtimeDirs, ...configuredPath]),
    '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin',
  ].filter(Boolean);
  const PATH = [...new Set(pathParts)].join(':');
  const log = path.join(home, 'Library', 'Logs', `${label}.log`);
  const envXml = Object.entries({ ...vars, PATH, HOME: vars.HOME || home }).map(([key, value]) => `    <key>${esc(key)}</key><string>${esc(value)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${esc(label)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${esc(node)}</string>
    <string>src/index.js</string>
  </array>
  <key>WorkingDirectory</key><string>${esc(root)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${envXml}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>StandardOutPath</key><string>${esc(existing.StandardOutPath || log)}</string>
  <key>StandardErrorPath</key><string>${esc(existing.StandardErrorPath || log)}</string>
</dict>
</plist>
`;
}

export function plistPath(label, home = process.env.HOME) {
  return path.join(home, 'Library', 'LaunchAgents', `${label}.plist`);
}
