// Convert native Codex JSONL events to the existing audit/receipt schema.
// Audit is observational; it does not enforce Claude-style permission rules.
export function auditCodexEvent(event, recorder) {
  const item = event?.item;
  if (!item || !/^item\.(started|updated|completed)$/.test(event.type)) return;
  let name;
  let input;
  if (item.type === 'command_execution') {
    name = 'Bash'; input = { command: item.command };
  } else if (item.type === 'mcp_tool_call') {
    name = `mcp__${item.server}__${item.tool}`; input = item.arguments ?? {};
  } else if (item.type === 'file_change') {
    name = 'Write'; input = {};
  } else return;
  // A malformed event without a stable item ID cannot be deduplicated safely.
  if (typeof item.id !== 'string' || !item.id) return;
  recorder.assistant({ message: { content: [{ type: 'tool_use', id: item.id, name, input }] } });
  if (event.type === 'item.completed') {
    recorder.user({ message: { content: [{ type: 'tool_result', tool_use_id: item.id,
      is_error: item.status === 'failed' || item.error != null || (item.exit_code != null && item.exit_code !== 0) }] } });
  }
}
