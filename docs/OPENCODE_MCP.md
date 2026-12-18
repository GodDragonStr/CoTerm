# opencode 加载 CoTerm MCP 说明

本文说明怎样让 **opencode**（或任意支持 MCP 的客户端）加载并使用 **CoTerm MCP**，以及为什么需要本地桥接、遇到问题怎样排查。这里的“MCP 插件”指 opencode 配置中的 MCP server 条目，不是 CoTerm 内部的终端插件（终端插件见 `plugins/PLUGIN_GUIDE.md`）。

> 维护约定：修改 `scripts/coterm-mcp-proxy.mjs`、`scripts/setup-opencode-mcp.mjs`、CoTerm MCP 发现文件格式、opencode 配置结构或安全边界时，必须同步更新本文档与 `docs/AGENT_INTEGRATION.md` / `docs/USAGE.md` 的对应段落。

## 1. 结论与整体架构

- CoTerm 内置 **MCP Streamable HTTP Server**，只监听 `127.0.0.1` 随机端口，使用随机 Bearer token 鉴权，并把 `{ url, token, pid, startedAt }` 写入 `<dataDir>/mcp.json`（权限 `0600`）。
- opencode 启动 MCP server 时使用的是 **stdio**（本地进程）或静态 **remote URL + headers**。CoTerm 的端口和 token 每次启动都会变，且 opencode 配置只在启动时加载一次，因此推荐使用本地 stdio **桥接脚本** `scripts/coterm-mcp-proxy.mjs`：

```
opencode（MCP Client）
   │  stdio：一行一个 JSON-RPC（tools/list、tools/call ...）
   ▼
coterm-mcp-proxy.mjs（本地子进程）
   │  读取 <dataDir>/mcp.json（每次按 mtime 选最新候选）
   │  Streamable HTTP + Authorization: Bearer <token>
   ▼
CoTerm 主进程 /mcp（127.0.0.1:<随机端口>）
   │  AgentBridge → DeviceSession / CommandExecutor
   ▼
终端会话（SSH / Telnet / Serial / Local）+ 轨迹 / 活动图谱 / 审批
```

优点：

- opencode 配置中**不保存 token**，只配置本地代理脚本路径；
- CoTerm 重启、端口和 token 轮换后，代理在下次 `tools/list` / `tools/call` 时自动读取新 `mcp.json` 重连；
- 同时兼容 quickstart（`HOME=.cache/home`）、默认启动（`~/.coterm`）与 `COTERM_DATA_DIR` 自定义目录。

## 2. 组成文件

| 文件/目录 | 作用 |
|---|---|
| `CoTerm/scripts/coterm-mcp-proxy.mjs` | stdio ↔ CoTerm HTTP MCP 桥接代理（动态发现、重连、无日志输出到 stdout） |
| `CoTerm/scripts/setup-opencode-mcp.mjs` | 幂等写入/删除 opencode 配置中的 `mcp.coterm`，支持 `--check` 验证 |
| `~/.config/opencode/opencode.jsonc`（或 `.json`） | opencode 全局配置，`mcp.coterm` 条目所在位置 |
| `<dataDir>/mcp.json` | CoTerm 启动时写出的发现文件（`url` / `token` / `pid` / `startedAt`，权限 0600） |
| `$XDG_CACHE_HOME/coterm/opencode-mcp-tools.json`（默认 `~/.cache/coterm/opencode-mcp-tools.json`） | 代理成功 `tools/list` 后的工具清单缓存；CoTerm 未运行时用于启动兜底，避免 opencode 报 `failed to get tools` |
| `CoTerm/packages/app-main/src/mcp/server.ts` | CoTerm 侧 MCP HTTP 服务、Bearer 鉴权与发现文件写入 |
| `CoTerm/packages/app-main/src/mcp/tools.ts` | 22 个 `coterm_*` 工具定义 |
| `CoTerm/packages/app-main/src/main.ts` | 启动 MCP Server，注入 `api.agent`、轨迹、多源活动采集与 `dataDir` |
| `CoTerm/docs/AGENT_INTEGRATION.md` | CoTerm 侧 MCP 原理、工具集与实测记录 |
| `CoTerm/e2e/mcp-agent-drive.spec.ts` | 真实 Electron + MCP Client 驱动终端端到端测试 |

## 3. 快速开始

1. **先启动 CoTerm**（必须保持运行）：
   ```bash
   cd <CoTerm>
   sh scripts/quickstart.sh
   # 或 npm start（默认数据目录 ~/.coterm）
   ```
2. **写入 opencode 配置**（幂等，可重复执行）：
   ```bash
   node scripts/setup-opencode-mcp.mjs --check
   ```
   - 不带 `--check` 只写配置；带 `--check` 会立即启动本地代理并调用 `tools/list`，输出工具数量（正常为 22；未启用轨迹时 19）。
   - 指定其他 opencode 配置：`node scripts/setup-opencode-mcp.mjs --config /path/to/opencode.jsonc`
   - 指定发现文件：`--discovery /path/to/mcp.json`；删除配置：`--remove`
3. **重启 opencode**：退出当前 opencode 进程后重新启动（配置和 MCP 工具列表只在进程启动时加载，当前会话不会热更新）。
4. 在新会话中确认工具列表中出现了 `coterm_*`（共 22 个）：例如 `coterm_list_sessions` 查活动会话、`coterm_list_devices` 查已保存会话、`coterm_open_session({name:"61"})` 直接打开已保存设备（秒级，且 CoTerm 窗口会立即出现该会话的实时终端标签页，人类可观察 AI 每条操作）。

> 若 opencode 配置被其他工具/同步流程覆盖，重新执行第 2 步并重启 opencode 即可。

## 4. 配置内容与字段

`setup-opencode-mcp.mjs` 写入的条目等价于：

```jsonc
{
  "mcp": {
    "coterm": {
      "type": "local",
      "command": [
        "node",
        "<CoTerm>/scripts/coterm-mcp-proxy.mjs",
        "<CoTerm>/.cache/home/.coterm/mcp.json"
      ],
      "enabled": true
    }
  }
}
```

- `type: "local"`：opencode 以子进程 + stdio 方式启动代理。
- `command[0] = "node"`：系统 PATH 中需有 Node.js（≥20）。代理通过相对脚本位置解析 `@modelcontextprotocol/sdk`，不依赖 opencode 的工作目录。
- `command[2]`：首选的 `mcp.json` 候选（quickstart 路径）；代理还会自动探测 `$COTERM_DATA_DIR/mcp.json`、`~/.coterm/mcp.json`、当前目录及其相邻 `CoTerm/.cache/...` 等候选，按文件 mtime 选择最新。
- 需要 opencode 在任意目录都能发现 normal 启动的 CoTerm：只需保证 `~/.coterm/mcp.json` 存在；脚本传入的 quickstart 路径仅作为显式候选。
- 安全：不要把 token 写进 opencode 配置或聊天记录；token 只存在 `<dataDir>/mcp.json`（0600）并由代理读取。

### 4.1 使用 setup 脚本时对 JSONC 的处理

脚本会解析 JSONC 注释/尾随逗号，然后以标准 JSON（2 空格缩进）重写整个 opencode 配置文件，**原有注释不会保留**。如果原配置有需要保留的注释，建议手动合并 `mcp.coterm` 段或在版本管理中保留原文件。

## 5. 工作流程（opencode 启动到工具调用）

1. opencode 读取配置，看到 `mcp.coterm`（`type: local`），启动 `node coterm-mcp-proxy.mjs ...`，使用 stdin/stdout 通信。
2. opencode 发 `initialize` / `tools/list`；代理读取候选 `mcp.json`，选 mtime 最新的可用条目，创建 `StreamableHTTPClientTransport` 连接 `url`，带 `Authorization: Bearer <token>`，转发 `tools/list`，返回 22 个 `coterm_*` 工具。
3. Agent 调 `coterm_list_devices` / `coterm_open_session` / `coterm_open_sessions` / `coterm_send_command` / `coterm_read_lines` / `coterm_get_events` 等；代理通过 HTTP 转发 `tools/call`，CoTerm 主进程把调用交给 `AgentBridge` → `DeviceSession` / `CommandExecutor`。Agent 新建/操作会话时主进程通过 `coterm:external-session`、`coterm:ai-activity` 通知渲染层，CoTerm 立即打开绑定同一 `sessionId` 的终端标签页，并在 AI 活动面板展示操作信息与操作意图。
4. 性能优化（Agent 流程）：
   - 操作意图：写操作/命令工具可传 `intent`（可选，建议 ≤20 字，超出 40 字自动截断；缺省按工具生成精简回退）与 `agentName`，例如 `coterm_send_command({sessionId:"s1", command:"show version", agentName:"opencode", intent:"查看设备版本"})`；批量工具支持顶层 `intent` 与每项 `targets[].intent`。意图只写一句目的，不要长段解释；只读/等待类工具无需传意图，也不会刷屏 AI 活动。
   - 批量打开：需要多个窗口时用 `coterm_open_sessions({names:["60","61","RP1","RP2"], intent:"巡检设备", concurrency:8})` 一次并发建立连接（单次最多 200 个、并发 8~32），替代多次串行 `coterm_open_session`；每个窗口返回独立 `{ok, sessionId, windowId, ...}`，单个失败不影响其余项。
   - 批量下发：多个窗口/同名终端建议先用 `coterm_list_sessions` 获取 `sessionId` / `windowId` / `title`，再用 `coterm_send_commands({windowIds:[...], command:"show version"})` 并发下发（单次最多 200 个目标、默认并发 8、最大 32）；长任务用 `coterm_start_commands` → `coterm_wait_commands` 并发轮询，必要时 `coterm_cancel_commands`。返回逐项 `{ok, sessionId, windowId, result|error}`，失败项互不影响。
   - 控制上下文体积：`coterm_get_trajectory` 默认 `limit=200`、`coterm_search_trajectory` 默认 `50`；`coterm_activity_graph` 默认 `limit=50` 且 `compact=true`（移除节点 `evidence` 与边 `id`，需要完整结构传 `compact:false`）；`coterm_activity_swimlanes` 默认 `limit=50`、`coterm_activity_intents` 默认 `limit=100`。优先用 `coterm_read_lines(sinceN)`、`coterm_get_events(sinceSeq)` 增量读取，避免每轮拉取全量。
   - 热路径成本：opencode 下的代理进程常驻，热调用实测约 3–5ms；实际耗时主要来自超大 JSON 进入 Agent 上下文、串行工具轮次与 SSH 握手，因此批量工具 + 紧凑输出 + 增量读取比微调代理转发更有效。实测 `coterm_activity_graph` 默认响应由约 1.1MB 降至约 97KB（`limit=50` + `compact=true`，约 11× 缩减）；E2E 中 `coterm_open_sessions(["61","62"])` 并行打开 2 个本地会话耗时约 53ms（单开约 52ms）。
4. CoTerm 重启后：旧 HTTP 连接失效；`mcp.json` 被重写（url/token/mtime 变化）。代理在下一次 `tools/list` 或 `tools/call` 时发现缓存 key 失效（或调用异常后重置缓存），自动连接新端口/新 token，无需修改 opencode 配置。
5. opencode 退出或关闭该 MCP 连接时，代理子进程随之退出；代理收到 SIGTERM/SIGINT 会关闭 MCP server 和上游连接。

## 6. 技术难点与设计解释

### 6.1 为什么不能直接把 CoTerm 地址写死到 opencode

- CoTerm 默认随机端口、随机 token，写入 `<dataDir>/mcp.json`（如 `http://127.0.0.1:40663/mcp`、36 位 token）。
- opencode 的 `remote` MCP 配置是静态 `url + headers`，且配置只在 opencode 进程启动时读取；CoTerm 每次重启后旧 URL/token 立即失效。
- 如果使用 `{env:VAR}` 插值，需要额外维护环境变量并固定 CoTerm 端口/token；对于普通用户不够无感。

### 6.2 为什么用本地 stdio 代理而不是直接 remote

- opencode 原生支持 `local`（子进程 stdio），代理可以把“静态 stdio 配置”变成“动态发现 + 可重连的 HTTP 客户端”。
- 代理是唯一知道 `mcp.json` 位置和 token 的进程；opencode 配置和日志不会暴露 token。
- 代理不向 stdout 写任何日志（stdout 是 MCP 协议帧），错误通过 MCP 错误返回；排查请直接运行 `setup-opencode-mcp.mjs --check` 或 `opencode` 日志。

### 6.3 发现文件候选与多实例

- 代理候选包括：显式传入路径、`COTERM_MCP_DISCOVERY`、`$COTERM_DATA_DIR/mcp.json`、`~/.coterm/mcp.json`，以及从当前目录/父级推断的 quickstart `.cache/home/.coterm/mcp.json`。
- 同机启动多个 CoTerm 实例时，代理按候选文件 **mtime 最新** 选择目标实例；需要固定连接某实例时，请显式传入该实例的 `mcp.json` 路径并避免其他候选更新，或使用稳定的 `COTERM_DATA_DIR`。
- 如果 `mcp.json` 残留（旧进程已退出、端口拒绝连接），代理会依次尝试其它候选；全部失败时向 opencode 返回明确错误。

### 6.4 连接失效与重试策略

- 代理读取候选 `mcp.json` 时先检查其中的 `pid` 是否仍存活；已退出进程留下的过期 `mcp.json` 会直接跳过，并给出“发现文件已过期”的明确错误，而不是抛出难以理解的 `fetch failed`。
- 代理缓存上游连接 key 为 `url + token + mtime`；任一变化都会重新连接并重建 MCP 会话。
- `tools/list` 最多重试 4 次（间隔 250ms），成功后把工具清单写入 `$XDG_CACHE_HOME/coterm/opencode-mcp-tools.json`。若仍连不上但存在缓存，代理会返回缓存清单，让 opencode 正常加载 `coterm_*` 工具（此时调用工具会收到“请确认 CoTerm 正在运行”的明确错误，CoTerm 启动后可重试）。
- `tools/call` 发生传输异常时，代理丢弃旧上游连接并返回错误；**不会在代理层自动重试 `tools/call`**，避免危险/有副作用的命令重复执行。下一次调用会尝试重新连接（重新读取 `mcp.json`）。

### 6.5 opencode 配置加载时机

opencode 配置与 MCP server 进程在启动时初始化；修改 `opencode.jsonc` 或改动 CoTerm 工具集后，**当前已运行的 opencode 会话不会热加载**，必须退出并重启 opencode。重启后新会话可见 `coterm_*` 工具。

### 6.6 CoTerm 未启动时的行为（`coterm failed to get tools` 的原因）

- opencode 启动时会调用 MCP 的 `tools/list`；如果此时 CoTerm 没有运行、`mcp.json` 仍指向已退出进程，代理第一次运行又**没有工具缓存**，该 MCP server 初始化失败，opencode 就会显示 `coterm failed to get tools`。
- 一旦代理成功连接过 CoTerm（例如运行过 `node scripts/setup-opencode-mcp.mjs --check`），工具清单会缓存到本地：之后即使启动 opencode 时 CoTerm 暂未运行，代理也能返回缓存清单，不再出现 `failed to get tools`；只是 `coterm_*` 工具调用会提示需要先启动 CoTerm，CoTerm 启动后即可正常使用。
- 代理不会无限等待 CoTerm 启动；首选顺序仍是 **先启动 CoTerm，再启动 opencode**。若首次使用且顺序反了：先启动 CoTerm，执行 `node scripts/setup-opencode-mcp.mjs --check` 预热缓存，再重启 opencode；或直接启动 CoTerm 后重启 opencode。

### 6.7 与 MCP 工具语义/安全的边界

- CoTerm MCP 共 22 个工具（活动会话/已保存会话列表与秒开/命令/读行/事件/分屏尺寸/断开/审批查询与决策/轨迹/工程活动图谱）；Agent 打开的会话会同步显示在 CoTerm 窗口。
- 命令执行统一经 `DeviceSession` 与 `CommandExecutor`，AI 操作会在行号栏、轨迹事件中标记 `actor.kind = "ai"`，可审计、可回放。
- 危险命令命中策略后返回 `pending_approval`，不会直接发送。生产中应把审批决策视为人工确认环节；当前 MCP 是**单一本地 token**，尚未实现多 Agent 身份隔离，请勿把该 token 暴露给不可信客户端，并避免让 Agent 自行批准危险命令。

### 6.8 备选：固定端口/token 的 remote 模式

若客户端不支持本地 stdio MCP，可用固定环境变量启动 CoTerm：

```bash
COTERM_MCP_PORT=52345 COTERM_MCP_TOKEN='<长随机串>' sh scripts/quickstart.sh
```

opencode 配 `type: "remote"`、`url: "http://127.0.0.1:52345/mcp"`、`headers: {"Authorization": "Bearer <长随机串>"}`。缺点是端口冲突需自行处理、token 会进入配置，且不自动适应 CoTerm 目录/轮换；优先使用本文的本地代理方案。

## 7. 验证方法

```bash
# 1. 确认 CoTerm 正在运行且有发现文件
cat .cache/home/.coterm/mcp.json   # 或 ~/.coterm/mcp.json（不要泄露 token）
# 2. 写入配置并做代理端到端检查（需 CoTerm 运行；同时预热 tools 缓存）
node scripts/setup-opencode-mcp.mjs --check
# 3. 重启 opencode 后让 Agent 调用：
#    coterm_list_sessions → 返回会话列表
#    coterm_list_devices → 返回已保存设备（如 61）
#    coterm_open_session(name="61") → 秒开已保存会话，CoTerm 窗口出现实时终端标签页
#    coterm_send_command(sessionId, "echo OPENCODE_MCP_OK")
#    coterm_activity_graph({})
```

CoTerm 仓库内已有对应测试：`packages/app-main/src/mcp/server.test.ts`（鉴权/tools/call/审批）与 `e2e/mcp-agent-drive.spec.ts`（真实 Electron + MCP Client 驱动本地终端）。

## 8. 故障排查

| 现象 | 可能原因 | 处理 |
|---|---|---|
| 重启 opencode 后没有 `coterm_*` 工具 | 配置缺失/被覆盖；opencode 未重启；启动顺序错误 | 重跑 `node scripts/setup-opencode-mcp.mjs`；确认配置文件在全局路径；先启动 CoTerm 再完全重启 opencode |
| opencode 显示 `coterm failed to get tools` | opencode 启动时 CoTerm 未运行或 `mcp.json` 指向已退出 pid，且本地还没有工具缓存 | 先启动 CoTerm（`sh scripts/quickstart.sh`），执行 `node scripts/setup-opencode-mcp.mjs --check`（会预热工具缓存），再完全重启 opencode；之后即使后启动 CoTerm 也能靠缓存加载工具 |
| `--check` 报连接失败 / 无 mcp.json | CoTerm 未运行，或 `mcp.json` 是已退出进程残留 | 启动 CoTerm，等看到 `mcp.json` 更新；确认 `pid` 对应进程存活且端口可连；再次 `--check` |
| 之前可用、CoTerm 重启后调用失败 | opencode 工具列表是启动时缓存/上游连接失效；首次重连失败 | 再调用一次或重启 opencode；确认新 `mcp.json` 可访问且 token 权限正常 |
| 工具都在但命令返回 `pending_approval` | 危险命令策略拦截，等待人工审批 | 在 CoTerm 界面批准/拒绝；不要试图让 Agent 绕过审批 |
| 代理启动报找不到模块 | 在错误目录使用了错误脚本路径/Node 版本过低 | 使用绝对路径 `scripts/coterm-mcp-proxy.mjs`；确认 `node -v` ≥ 20 |
| opencode 配置被改写/注释丢失 | setup 脚本以标准 JSON 重写；或外部配置同步覆盖 | 备份原配置注释，手动合并；重新执行 setup 脚本并重启 opencode |
| 端口/token 暴露风险 | remote 配置中写死 token 或误暴露 mcp.json | 优先本地代理；确保 `mcp.json` 权限 0600；不要提交 token；轮换 token 重启 CoTerm |

## 9. 维护与变更同步清单

以下任一改动发生时，**必须同步更新本文档**（以及被影响的其他文档）：

1. `scripts/coterm-mcp-proxy.mjs`：发现候选顺序、连接/重试/重置策略、环境变量、日志输出方式、支持的 MCP 方法。
2. `scripts/setup-opencode-mcp.mjs`：参数、写入字段、JSONC 处理方式、默认配置路径。
3. CoTerm MCP 侧 `packages/app-main/src/mcp/server.ts`：端口/token/发现文件路径或格式、鉴权、固定端口/token 环境变量。
4. `packages/app-main/src/mcp/tools.ts`：工具数量、名称、参数或权限/审批语义变化。
5. opencode 版本升级导致 `mcp` 配置 schema 变化（`local`/`remote` 字段、stdio 启动方式）。
6. `packages/app-main/src/ipc/contract.ts` / `preload.ts` / `App.tsx`：新增 Agent 会话 UI 同步事件或渲染层标签页绑定逻辑时，更新本文的流程/工具章节。
7. 相关章节同步：`docs/AGENT_INTEGRATION.md` 第 1/4/5 节、`docs/USAGE.md` 第 11 节、`plugins/PLUGIN_GUIDE.md`（仅当混淆了终端插件与 MCP 时说明）。

同步检查项：文档中的路径/命令可直接复制执行；`setup-opencode-mcp.mjs --check` 在本机可用；`AGENT_INTEGRATION` 与本文的配置方式不矛盾；不得在文档中写入真实 token。
