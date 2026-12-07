// This candidate deliberately has no activation switch for unverified permissions.
// Remove a blocker only after a separate implementation and independent review.
import { turnFromLegacyCall } from './turn-context.js';
import { resolveTargetChatTurn } from './target-chat-context.js';

export class MigrationBlocked extends Error {
  constructor(capability) {
    super(`迁移安全边界尚未验证，${capability}保持暂停。`);
    this.code = 'CODEX_MIGRATION_BLOCKED';
    this.capability = capability;
    this.producedOutput = true; // No retry or automated diagnosis may replay this.
  }
}

export function assertMigrationConfig(env = process.env) {
  if (env.BMS_TOOL_ENABLED === '1') throw new MigrationBlocked('业务只读 MCP');
  if (env.BRAIN_TOOL_ENABLED === '1') throw new MigrationBlocked('公司大脑 MCP');
  if (String(env.OWNER_TOOL_PROFILE || '').trim().toLowerCase() === 'strict') throw new MigrationBlocked('strict 工具权限');
  if (String(env.DAILY_SESSION || '').trim().toLowerCase() === 'on') throw new MigrationBlocked('每日会话自动交接');
  if (env.CLAUDE_FALLBACK_BIN) throw new MigrationBlocked('Claude 备用账号');
}

export function codexTurn(chatId, isOwner, opts = {}) {
  let turn = opts.turn ?? turnFromLegacyCall(chatId, isOwner, opts, {
    profile: process.env.OWNER_TOOL_PROFILE || 'audit', bizOn: false, brainOn: false,
  });
  if (!opts.turn && turn.kind === 'owner-group') turn = resolveTargetChatTurn({ isOwner, chatType: opts.chatType, chatId, profile: turn.profile });
  if (turn.private && !isOwner) throw new MigrationBlocked('身份不一致的私密回合');
  if (turn.biz || turn.brain) throw new MigrationBlocked('业务或公司大脑 MCP');
  if (turn.profile === 'strict') throw new MigrationBlocked('strict 工具权限');
  if (turn.kind === 'guest') {
    if (isOwner || turn.isOwner || turn.private || turn.workspace !== 'guest' || turn.toolSet !== 'guest'
      || !/^(1|true|yes)$/i.test(process.env.ALLOW_NON_OWNER || 'false')) throw new MigrationBlocked('访客原生权限门');
    return turn;
  }
  // This preserves target owner chat behavior, not Claude strict permissions.
  if (!isOwner || !turn.isOwner || turn.workspace !== 'owner' || turn.toolSet !== 'owner') throw new MigrationBlocked('身份不一致的工具档');
  if (turn.kind !== 'owner-dm' && !(turn.kind === 'owner-group' && turn.nativeOwner === true)) throw new MigrationBlocked('主动任务模型调用');
  return turn;
}

export const AUTOMATION_PAUSED = true;
export const AUTOMATION_PAUSE_NOTE = '迁移候选的定时任务和心跳保持暂停；源桥仍负责执行。';
