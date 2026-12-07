# v2.3.0 Codex parity implementation plan

Goal: Reinstall the existing Codex bridge using feishu-claude-bridge v2.3.0 (d7ea8aef), preserving framework/features and replacing only the engine.
Architecture: Upstream message/scheduler/store/outbound/MCP/core helpers; Codex adapter provides equivalent runtime interfaces, lane selection, memory injection and CLI supervision. Preserve existing Codex guardrails and DOCX extraction.
Global constraints: Retain owner, credentials, sessions, workspace/memory/skills/schedules and Lark isolated profile; only restart com.demrycheng.feishu-codex-bridge. No publishing/pushing or other Claude/OpenClaw services changes. Keep Astra high; exec model opt-in, default same model.

- [x] Runtime adapter: src/codex.js; upstream-equivalent routeTurn, execModel/execEffort, opts.lane/model/effort, scheduled execution defaults, reset generation, ephemeral sessions, output-aware retries, workspace initialization, atomic env persistence, Codex JSONL stream handling. Tests prove both lane choices and no guest credential grants.
- [x] Installation tooling: src/doctor.js, src/launchd.js and scripts/{doctor,install-service,uninstall-service,register}.js, corresponding tests. Codex login status (stdout and stderr), app-bundled CODEX_BIN respected, service label stays Codex, existing service env retained.
- [x] Framework parity: port upstream src/index.js and mcp-feishu.js; preserve Codex-only DOCX extraction/messages handling and runtime identity recovery. Scheduler and outbound modules remain identical to release.
- [x] Update package metadata to 2.3.0, README/docs/templates/examples for Codex semantics and parity limitations (Claude tool syntax cannot be passed to Codex; owner workspace-write plus guest read-only).
- [x] Run upstream-compatible tests and adapter tests; independent code review. Back up installation/state, deploy only code, reinstall locked dependencies, doctor, restart exact service, live new/resume lane probes and Feishu/Lark read-only health checks.

Ruling: User explicitly requested complete replacement with upstream v2.3.0 while keeping Codex. Proceed within that approved design; do not ask again to implement it. No separate execution model specified, so keep Astra high for both until /model exec is set.

Verification: full installed test suite 119 passing; doctor all checks passing; live Astra High chat and exec-lane resume preserved a test marker in the same thread. Code deployment backup recorded in data/v230-deployment-backup-path.txt. Protected runtime hashes unchanged. Lark user authorization currently token_missing; owner must complete device flow. Precise local Codex rollout context telemetry reviewed and deployed; failed/partial turns cannot trigger recycling.
