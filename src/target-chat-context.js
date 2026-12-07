import { resolveTurn } from './turn-context.js';

// Compatibility decision: retain the existing Codex actor-based chat behavior.
// Destination privacy stays separate, so this cannot grant new sensitive tools.
export function resolveTargetChatTurn(input) {
  const turn = resolveTurn({ ...input, source: 'chat', bizOn: false, brainOn: false });
  if (input.isOwner !== true) return Object.freeze({ ...turn, nativeOwner: false });
  return Object.freeze({ ...turn, nativeOwner: true, workspace: 'owner', toolSet: 'owner', sessionKey: input.chatId });
}
