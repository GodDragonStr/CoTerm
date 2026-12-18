# CoTerm 与 Agent 集成（MCP）

CoTerm 已内置 **MCP（Streamable HTTP）** 服务端；Agent 无需改 CoTerm 架构，读取发现文件即可连接并驱动终端。

## 1. 原理

- CoTerm 主进程启动后，在 `127.0.0.1` 的随机端口挂载 `/mcp` 端点（Streamable HTTP，JSON response 模式）；可用 `COTERM_DISABLE_MCP=1` 关闭。
- 每个 MCP 会话（`initialize`）创建独立的 `McpServer` + transport，按 `mcp-session-id` 复用；成功启动后把 `{ url, token, pid, startedAt }` 写入 `<dataDir>/mcp.json`（权限 `0600`；`dataDir` 为 `$COTERM_DATA_DIR` 或 `~/.coterm`）。
- 鉴权：除本地发现文件外不暴露其他信息；所有 HTTP 请求必须带 `Authorization: Bearer <token>`，无 token 返回 401；token 每次启动随机重新生成。
- 工具执行链路：`MCP tools/call → AgentBridge（由 createHandlers 实现）→ DeviceSession / CommandExecutor`。Agent 通过 MCP 新建/打开会话后，主进程会发送 `coterm:external-session` IPC，渲染层立即打开对应终端标签页并绑定同一 `sessionId`，人类可在 CoTerm 窗口实时看到 AI 的每条命令与输出（`e2e/agent-open-session.spec.ts` 覆盖）。因此 Agent 下发命令与人类按键走同一出口，具备：
  - 危险命令策略拦截 + 人工审批（`pending_approval` / `coterm_resolve_approval`，审批仍由人类在 CoTerm 确认）；
  - AI 操作者在轨迹/行号栏/事件流中可区分（`actor.kind = 'ai'`）；
  - 事件按递增 seq 记入 `EventLog`，供 Agent 增量拉取；
  - 活动图谱查询通过 `ActivitySourcesService` 与轨迹一起聚合终端/Git/Dagu/PostgreSQL 多源活动。

## 2. 目录与模块

| 路径 | 作用 |
|---|---|
| `packages/app-main/src/mcp/server.ts` | 内嵌 HTTP 服务、Bearer 鉴权、stateful transport、`mcp.json` 发现文件 |
| `packages/app-main/src/mcp/tools.ts` | 工具注册与输入 schema（22 个工具，见下表） |
| `packages/app-main/src/mcp/bridge.ts` | `AgentBridge` 能力面接口（会话/命令/审批） |
| `packages/app-main/src/mcp/events.ts` | 轨迹事件总线带 seq 的 `EventLog`，供 `coterm_get_events` 增量拉取 |
| `packages/app-main/src/ipc/handlers.ts` | `createHandlers` 实现 `api.agent`（`AgentBridge`） |
| `packages/app-main/src/main.ts` | 启动 `startMcpServer`，注入 `api.agent`、`trajectory`、`activitySources`、`dataDir` |
| `packages/app-main/src/trajectory.ts`、`activity.ts`、`activity-sources.ts` | 轨迹、活动图谱与多源采集（Git/Dagu/PostgreSQL） |
| `packages/app-main/src/mcp/server.test.ts` | MCP 端到端单测（鉴权、tools/list、tools/call、审批） |
| `e2e/mcp-agent-drive.spec.ts` | 真实 Electron 启动 + 发现文件 + MCP Client 驱动本地终端全链路 E2E |
| `scripts/coterm-mcp-proxy.mjs` | opencode 本地 stdio MCP 桥：动态发现 `mcp.json`、转发到 CoTerm Streamable HTTP |
| `scripts/setup-opencode-mcp.mjs` | 幂等写入 opencode 的 `mcp.coterm`，支持 `--check` 验证代理连通性 |
| `docs/OPENCODE_MCP.md` | opencode 加载 CoTerm MCP 的详细说明（原理、技术难点、配置、排障、同步约定） |
| `docs/AGENT_INTEGRATION.md` | 本文档（原理、目录、客户端配置与实测结论） |

## 3. 工具集（22 个）

| 工具 | 作用 |
|---|---|
| `coterm_list_sessions` | 列出当前活动终端会话（`sessionId` / `windowId` / `title` / `profileId`，同名窗口可用 `windowId` 区分） |
| `coterm_list_devices` | 列出会话库中已保存的设备/会话（`id/name/group/protocol/host/port/user`，不含密码） |
| `coterm_open_session` | 按 `name` 或 `deviceId` 秒开一个已保存会话（自动使用保存凭据），并在 CoTerm 窗口打开实时可见的终端标签页供人类观察 |
| `coterm_open_sessions` | 一次并行打开多个已保存会话（`names` 或 `deviceIds`，单次最多 200 个，默认并发 8、最大 32），返回逐项 `{ok, sessionId, windowId, ...}`，适合多窗口批量操作 |
| `coterm_connect` | 按原始连接参数连接设备（`telnet`/`ssh`/`serial`/`local`）并返回 `sessionId`；支持 `continuedFrom` 续接上一段会话记录；同样会在 CoTerm 窗口显示终端 |
| `coterm_send_command` | 下发命令并等待提示符，返回 `{ status, cmdId, command, output }`；危险命令返回 `pending_approval`；支持 `sessionId` 或 `windowId` |
| `coterm_start_command` | 异步下发长耗时命令并立即返回 `{status, cmdId}`；支持 `sessionId` 或 `windowId` |
| `coterm_wait_command` | 等待异步命令完成或返回当前进度快照（`timeoutMs=0` 立即取快照） |
| `coterm_cancel_command` | 取消运行中或排队中的异步命令 |
| `coterm_send_commands` | 向多个终端窗口并发下发命令并等待各自提示符（单次最多 200 个目标，默认并发 8、最大 32）；支持 `targets` / `sessionIds` / `windowIds`，逐项独立结果与 `windowId` |
| `coterm_start_commands` | 向多个终端窗口并发启动异步命令并返回各自 `cmdId`，危险命令逐项挂起为 `pending_approval` |
| `coterm_wait_commands` | 并发等待多个窗口的异步命令完成或返回进度快照（`timeoutMs` 默认 15000） |
| `coterm_cancel_commands` | 并发取消多个窗口的异步命令 |
| `coterm_read_lines` | 按 `sinceN` 增量读取会话输出行 |
| `coterm_get_events` | 按 `sinceSeq` / `sessionId` 增量拉取事件（行/命令/审批/断开等） |
| `coterm_resize` | 调整终端行列数 |
| `coterm_disconnect` | 断开一个会话 |
| `coterm_list_approvals` | 列出待人工确认的危险命令 |
| `coterm_resolve_approval` | 对待审批命令做批准/拒绝 |
| `coterm_get_trajectory` | 按条件查询轨迹（设备/时间/关键词/类型） |
| `coterm_search_trajectory` | 按关键字搜索轨迹 |
| `coterm_summary_trajectory` | 轨迹摘要（命令/文件路径/错误 Top） |
| `coterm_activity_graph` | 工程活动图谱：终端会话/命令/文件/审批/意图 + Git/Dagu/PostgreSQL 外部节点与关系 |
| `coterm_activity_swimlanes` | 多源活动泳道（终端会话 + Git 仓库 / Dagu DAG / PostgreSQL 数据库） |
| `coterm_activity_intents` | 意图识别（终端操作意图 + 代码提交/工作流执行/数据库活动） |

### 操作意图（`intent`）与 Agent 名称

写操作与命令类工具（`coterm_open_session` / `coterm_open_sessions` / `coterm_connect` / `coterm_send_command` / `coterm_start_command` / `coterm_cancel_command` / `coterm_send_commands` / `coterm_start_commands` / `coterm_cancel_commands` / `coterm_resize` / `coterm_disconnect` / `coterm_resolve_approval`）支持可选参数：

- `intent`：本次操作目的一句话，**简短精炼（建议 ≤20 字）**；服务端会压缩空白、去掉“意图：/intent:”前缀，超过 40 字符自动截断并追加省略号。省略时按工具自动生成精简回退描述（如 `执行终端命令`、`打开会话`、`批准危险命令`）。请把上下文留给命令与结果，不要为凑意图输出长句。
- `agentName`：Agent 名称，写入事件 `actor.name` 并展示在 CoTerm 的 AI 活动面板。
- 批量工具支持顶层 `intent` 与 `targets[].intent`（逐项覆盖）；`coterm_wait_commands` 为只读轮询，不接受操作意图。命令/取消/打开等写操作返回结果会带回实际 `intent`。
- CoTerm 的 AI 活动面板统一展示“操作信息 + 意图”：命令卡显示意图、命令、窗口、状态与指标；打开/连接/断开/调整尺寸/审批等非命令操作显示操作名与意图。只读/轮询类工具不记录 AI 活动，避免刷屏。

## 4. 客户端配置（opencode / 兼容 MCP 客户端）

详细原理、技术难点与排障见 **`docs/OPENCODE_MCP.md`**。opencode 推荐使用本地 stdio 代理（自动适应 CoTerm 端口/token 轮换）：

1. 先启动 CoTerm（保持运行）；执行幂等配置脚本并做代理连通性检查：
   ```bash
   node scripts/setup-opencode-mcp.mjs --check
   ```
   脚本会向 `~/.config/opencode/opencode.jsonc`（或 `.json`）写入：
   ```jsonc
   {
     "mcp": {
       "coterm": {
         "type": "local",
         "command": ["node", "<CoTerm>/scripts/coterm-mcp-proxy.mjs", "<CoTerm>/.cache/home/.coterm/mcp.json"],
         "enabled": true
       }
     }
   }
   ```
2. 重启 opencode（配置只在启动时加载）；确认工具列表出现 `coterm_*`（22 个）。代理动态读取 `<dataDir>/mcp.json`；CoTerm 重启后自动发现新端口/token，无需改 opencode 配置。
3. 备选：若客户端只能使用 static remote，启动 CoTerm 时固定 `COTERM_MCP_PORT` / `COTERM_MCP_TOKEN`，opencode 配 `type: "remote"`、`url` 与 `Authorization: Bearer <token>`；或直接把 `mcp.json` 的当前 `url` + token 填入（仅适合短期调试，CoTerm 重启后失效）。
4. 安全边界：仅监听 `127.0.0.1`、token 仅在 `0600` 的 `mcp.json`；不要把 token 暴露到公网/提交仓库；危险命令保持策略 + 人工审批；当前单 token 未做多 Agent 身份隔离。

## 5. 实测状态

- 运行中 CoTerm 的 `mcp.json`（pid 与主进程一致，权限 0600）可直接用 MCP Client 连接：`tools/list` 返回 22 个工具，`coterm_list_sessions` / `coterm_list_devices` / `coterm_open_session` / `coterm_open_sessions` 等正常返回。
- `e2e/agent-open-session.spec.ts` 实测通过：Agent 用 `coterm_open_session(name="61")` 打开已保存会话，CoTerm 窗口立即出现会话标签页并实时显示随后 `coterm_send_command` 的命令输出；本地会话打开耗时约 67ms（SSH 另加握手/登录时间）。
- 性能与上限：多会话使用 `coterm_open_sessions` / 批量工具并发执行（单次最多 200 个目标、默认并发 8、最大 32；实测并行开 2 个本地会话约 53ms）；批量工具结果逐窗口返回 `windowId`，同名窗口可用 `windowId` 或 `sessionId` 精确指定。实际可操作上限还受本机连接数、远端 SSH 会话数及 xterm 内存限制，建议按设备类型控制并发度；轨迹/活动工具默认限制 `limit` 且 `coterm_activity_graph` 默认 `compact=true`（需完整结构传 `compact:false`，默认响应约 1.1MB → 97KB）；`coterm_read_lines` / `coterm_get_events` 使用 `sinceN` / `sinceSeq` 增量读取。opencode 下代理常驻，热调用约 3–5ms，主要耗时来自过大的 JSON 响应、串行工具轮次与 SSH 建连。
- `e2e/mcp-agent-drive.spec.ts` 实测通过：真实 Electron 启动 → 读取 `<dataDir>/mcp.json` → MCP Client 鉴权连接 → `coterm_connect(protocol=local)` → `coterm_send_command("echo MCP_AGENT_OK")` 返回 `status=ok` → `coterm_read_lines` 读到输出 → `coterm_get_events` 看到 `actor=ai, origin=agent` → `coterm_activity_graph` 可查 → `coterm_disconnect`。
- `packages/app-main/src/mcp/server.test.ts` 覆盖无 token 401、tools/list、`send_command`、事件增量拉取、操作意图归一化/回退/透传、危险命令 `pending_approval`，以及 `coterm_send_commands` / `start_commands` / `wait_commands` / `cancel_commands` 的并发批量、逐项意图、逐项失败与 `windowId` 路由；`intent.test.ts` 覆盖意图清洗与截断。
- 结论：**MCP 已适配，Agent 可以通过 `mcp.json` 直接驱动 CoTerm**；当前版本同时支持 `continuedFrom` 会话续接与多源工程活动图谱查询。

## 6. 方案取舍

| 方案 | 适用 | 评价 |
|---|---|---|
| **MCP（已采用）** | opencode web / DeepSeek Harness 等 MCP 客户端 | 标准协议、权限/审计/审批现成、无需改主架构 |
| 自定义工具桥 | 不支持 MCP 的 Harness | 可薄适配层把工具调用映射到 MCP `tools/list`/`tools/call` |
| 内嵌 Agent 或插件承载 Agent | 仅需内对话 / UI 扩展 | 与外部 Agent 目标冲突，不推荐；插件只适合终端侧扩展（如高亮） |
