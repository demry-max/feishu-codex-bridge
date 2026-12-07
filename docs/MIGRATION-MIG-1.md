# BRIDGE-MIG-1 运行配置

## 开关缺省

下表以现有桥接配置为基础，列出不添加迁移相关环境变量时的行为。

| 机制 | 缺省 | 生效条件和行为 |
| --- | --- | --- |
| Owner 私聊忙时队列 | 关 | `OWNER_MESSAGE_QUEUE` 精确等于 `true` 时启用。普通消息按到达顺序进队，已有轮次结束后出队。 |
| 入站去重、过期登记和会话游标 | 开 | 实时事件按消息 ID 落盘去重。首次启动水位线之前的消息和超过 `BRIDGE_STALE_MS` 窗口的消息只登记。 |
| 关闭期间的入站和出站结果回执 | 开 | 退出期间未处理的消息记本地回执。正常轮次也记录回复完成或结果待确认，供核对。 |
| 长连接看门狗 | 开 | 等待 SDK 的 `onReady`，监视重连和连接失败，异常时按退出阶梯交给 launchd 拉起。 |
| 出站分段、请求去重和失败回传保留 | 开 | 回复、附件和语音使用区分逻辑发送的请求 UUID。卡片失败会尝试纯文本。应答不明时沿用请求键，失败的回传文件留在本地。定时任务的延迟发送重试随调度暂停。 |
| Owner 私聊会话定位 | 开 | 读取签名记录。缺失、无效或归属不一致时保持未知，收到 owner 的私聊后更新。 |
| 工具审计 | `audit` | `OWNER_TOOL_PROFILE` 缺省为 `audit`，记录原生 Codex 工具事件，自动日报暂停。 |
| 定时审批框架 | 开 | 等待批准的目标使用签名确认记录。`SCHED_APPROVAL_MODE` 缺省为 `command`，`button` 选择卡片交互。调度暂停期间不会因 tick 自动发卡。 |
| 访客调用 | 关 | `ALLOW_NON_OWNER` 显式设为 `1`、`true` 或 `yes` 时允许，仍使用访客工作区和只读权限。 |
| 每日会话 | 关 | `DAILY_SESSION` 缺省为 `off`。`shadow` 可记录观察数据，自动交接模式 `on` 被拒绝。 |
| BMS、公司大脑、strict、Claude 备用账号 | 关 | 迁移边界拒绝 `BMS_TOOL_ENABLED=1`、`BRAIN_TOOL_ENABLED=1`、`OWNER_TOOL_PROFILE=strict` 和 `CLAUDE_FALLBACK_BIN`。 |

迁移无必填新环境变量。现有飞书凭据和 Codex 配置继续使用。

## 新增状态文件

`data/` 指桥接数据目录，可用既有 `DATA_DIR` 指定。文件按实际事件写入。

| 路径 | 用途 |
| --- | --- |
| `data/inbound-seen.json` | 入站消息去重和首次启动水位线。 |
| `data/inbound-cursor.json` | 每个会话最新的入站时间。 |
| `data/owner-dm.json` | 绑定 owner 的签名私聊会话记录。 |
| `data/migration-unprocessed.jsonl` | 退出未处理、回复完成和结果待确认的元数据回执。 |
| `data/tool-audit.jsonl` | 原生工具调用审计。 |
| `data/outbox-unsent/` | 未能回传的文件，目录权限为 `0700`。 |
| `data/sched-approvals.json` | 确认或拒绝定时任务后保存的签名决定。 |
| `.env.sched-approval-key` | 仓根的审批与私聊记录签名密钥，初始化时按需以 `0600` 创建。Git 忽略此文件，可用 `BRIDGE_APPROVAL_KEY_FILE` 指定路径。 |
| `data/daily-session/state.json`、`data/daily-session/rounds-<keyhash>.jsonl` | 仅启用每日会话观察模式时产生的状态与轮次记录。 |
| `data/schedule-state-notices.json`、`data/heartbeat-state.json`、`data/heartbeat-signals.json`、`data/tool-audit-state.json` | 随定时、心跳和审计日报机制预留的状态路径。暂停期间的正常启动不写入这些文件。 |

## 暂停项

- `AUTOMATION_PAUSED=true` 暂停启动通知、定时 tick 和启动恢复。Codex 桥的 36 个 schedule 保持 `enabled=false`，诸葛亮继续运行定时任务。`/tasks` 显示暂停说明。
- 启动、ready、重连和低频巡检均不触发消息补拉。Owner 私聊状态缺失或损坏时，启动也不发探测消息。
- 心跳、巡检台账的主动动作和工具审计日报暂停。主动 `sched:*` 模型调用在启动 CLI 前被拒绝。
- 默认关闭每日会话观察，自动交接和自动回放保持暂停。退出期间未处理的消息只记回执。
