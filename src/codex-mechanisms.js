// Bridge mechanism facade: execution remains native Codex, never Claude argv.
import { runCodex, sessionInfo as nativeSessionInfo } from './codex.js';
import { createToolTurn } from './tool-audit.js';
import { fenceUntrusted } from './messages.js';
export * from './codex.js';
export { createToolTurn, startToolAuditSummary } from './tool-audit.js';
export { detectConfirm } from './tool-policy.js';
export const OWNER_TOOL_PROFILE = process.env.OWNER_TOOL_PROFILE || 'audit';
export const BIZ_ON = false;
export const BRAIN_ON = false;
export const runClaude = runCodex; // Source mechanism dependency name, not a CLI adapter.
export function sessionInfo(...args) {
  return nativeSessionInfo(...args) + '\n- 工具审计：观察记录（不代表 strict 权限执行）\n- 迁移主动任务：暂停\n- 业务/公司大脑 MCP：暂停，强制权限边界待验证';
}
export function schedDiagPrompt(job, error) {
  return '仅说明错误，不执行任务。\n' + fenceUntrusted('任务与错误', JSON.stringify({ prompt: job.prompt, error }));
}
export function warnOwnerBroadBash(log = console.error) {
  log('[migration] 保留原 Codex owner 群聊、Feishu MCP 和显式 guest 原生档；既存同用户环境隔离未强化。BMS/brain 与新增专用工具档保持暂停；审计仅观察。');
}
