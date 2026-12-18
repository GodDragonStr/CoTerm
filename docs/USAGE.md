# CoTerm 使用手册

> 面向使用者。MCP 集成见 `docs/AGENT_INTEGRATION.md` 与 `docs/OPENCODE_MCP.md`，性能与数据边界见 `docs/PERFORMANCE_HISTORY.md`。

---

## 0. 三种上手方式（按快慢排序）

| 方式 | 命令 | 耗时 | 适合 |
|---|---|---|---|
| **A. 直接用打包好的安装包** | 见第 1 节 | 10 秒 | 只想用，不看代码 |
| **B. 源码一键启动** | `./scripts/quickstart.sh` | 30 秒（首次含构建） | 想随时改代码/看日志 |
| **C. 真机验收脚本** | 见第 8 节 | 1 分钟 | 验证连接与协议 |

### B. 源码一键启动

```bash
cd CoTerm
./scripts/quickstart.sh
```

脚本会自动处理"家目录只读"（把 `HOME`/`XDG_*` 指到仓库内），再构建并启动。
**改了代码后重跑这一条即可**，不用记任何环境变量。

## 1. 最快上手（安装包）

```bash
tar xzf CoTerm-0.1.0-linux-x64.tar.gz
cd CoTerm-linux-x64
./CoTerm.sh
```

`CoTerm.sh` 会自动处理"家目录不可写"的环境（把 `HOME` / `XDG_*` 切到可写目录再启动）——国产化受控机器上很常见，直接跑二进制会闪退。

**环境要求**：x86_64 Linux、glibc ≥ 2.28、X11。缺库时启动会给出中文提示（`libgtk-3` / `libnss3` / `libX11` 是硬依赖）。

---

## 2. 第一次连接一台设备

界面分三块：**左侧会话/历史** · **中间终端** · **右侧高亮命中**。

1. 中间空白 pane 里填：
   | 字段 | 说明 |
   |---|---|
   | 协议 | `telnet`（老设备/带外口）或 `ssh` |
   | 主机 | IP 或域名 |
   | 端口 | telnet 常 23、SSH 常 22；设备改过端口就填实际值 |
   | 用户名 / 密码 | 本次登录用；密码只用于本次连接，不落盘 |
2. SSH 会多出两个勾选项：
   - **信任该主机指纹**：不勾会直接拒绝连接（不静默信任）。首次连接请核对指纹后再勾。
   - **允许老算法**：设备只支持 `ssh-rsa` / `diffie-hellman-group1-sha1` / `3des-cbc` 时必须勾选，否则握手失败。
   - **私钥登录**（可选）：「高级选项 → SSH 私钥路径」填私钥文件路径（如 `~/.ssh/id_ed25519`），口令可填、不落盘。**私钥优先于密码**；不填则用密码。
   - **串口 Console**：协议选 `serial`，「串口设备」填 `/dev/ttyUSB0`（或 `/dev/ttyS0`），「波特率」填 `9600`/`115200` 等；无需用户名/密码（Linux 下用 `stty` 配置 8N1，无需额外驱动）。
3. 点 **连接**。连上后：
   - 设备 banner、MOTD、提示符会自动出现（不需要手动敲回车）
   - 系统自动识别厂牌（ZTE `ZXR10` / 华为 `VRP`），并按该厂牌的命令关闭分页
   - 打字有即时回显（逐字符），中文/GBK 输出不会乱码

> 连接会自动**永久落盘**（见第 5 节），不需要额外操作。

---

## 3. 终端操作

| 操作 | 方式 |
|---|---|
| 上下分屏 | `Ctrl+Shift+D` |
| 左右分屏 | `Ctrl+Shift+E` |
| 关闭当前 pane | `Ctrl+Shift+W` |
| 切换焦点 | 鼠标点某个 pane |
| 断开连接 | 终端右上角 **断开** |
| 窗口清屏 | 终端右上角 **清屏** / **视图 ▾ → 清屏** / `Ctrl+Shift+K`（仅清本地显示，不向设备发命令、不断开会话） |
| 滚动 | 鼠标滚轮 / `Shift+PageUp` |

- **行号 + 时间戳**：终端左侧那一条。行号从 1 开始、永不重排；设备 80 列硬折行的续行**不给行号**（灰空槽），但保留时间戳——这是刻意设计的语义，避免把"设备折行"当成"新逻辑行"。
- **长输出分页**：连上时已自动 `terminal length 0`（ZTE）或 `screen-length 0 temporary`（华为）。若设备不支持关闭分页，程序会自动翻页，并且**翻页期间你敲的键会排队、不会漏进下一条命令**。
- **疑似断开提示**：发过命令后长时间收不到数据，终端上方会出现橙色提示条；设备恢复输出后自动消失。

---

## 4. 高亮

右侧「高亮命中」面板列出所有被规则命中的行；终端里对应文字**按配色染色**。

内置 24 条规则（来自你提供的 Tabby 配置，已实测可用）：

| 类别 | 例子 |
|---|---|
| 提示符 | `rp2#`、`<HUAWEI>`、`[HUAWEI-GigabitEthernet0/0/1]`（青色加粗） |
| 错误 | `%Error 140303`、`Invalid input`、`Failed`（红色加粗） |
| 告警 | `Warning`、`Info:`（橙色） |
| 分页 | `---- More ----`（灰底白字） |
| 接口 | `xgei-0/2/0/16.00000100`、`GE0/0/1`、`Eth-Trunk1`（浅蓝） |
| 地址 | IPv4/掩码（青绿）、MAC（紫） |
| 状态 | `UP`/`Active`（绿）、`DOWN`/`Inactive`（红） |
| 结构 | `[MPUF, shelf 0, slot 20]:`（橙）、`#`/`!` 分隔行（灰） |

### 改规则 / 加规则

规则文件：`plugins/highlighter-rules/rules.json`

```json
[
  { "pattern": "\\bOSPF\\b", "style": { "fg": "#FFD700", "bold": true } },
  { "pattern": "(?i)\\b(flap|flapping)\\b", "flags": "i", "style": { "fg": "#FF5555" } }
]
```

- `pattern` 是正则；`flags` 可加 `i`（忽略大小写）
- `style` 支持 `fg` / `bg` / `bold`
- 改完**重启应用**生效；坏正则只跳过该条，不会拖垮其它规则

### 从 Tabby 配置导入

```bash
node tools/import-tabby.mjs <你的-tabby-highlight.json>
```
会覆盖 `rules.json`（原 Tabby 配置留档在 `plugins/highlighter-rules/tabby-hw-zte.source.json`）。

---

## 5. 会话记录（落盘）

存储位置：`$COTERM_DATA_DIR`，未设置则为 `~/.coterm`。

```
~/.coterm/
├─ sessions/<设备>/<时间戳>-<会话id>/
│   ├─ stream.cast    # 原始字节（回放用，颜色/控制序列不丢）
│   ├─ lines.jsonl    # 语义行：行号、时间戳、类型、文本（已脱敏）
│   └─ meta.json      # 设备、协议、起止时间、关闭原因、计数器
└─ reports/           # 导出的 PNG / PDF
```

- **默认永久保留**（不会自动清理）
- **密码类内容自动脱敏**：`password` / `secret` / `community` 的值写成 `********`，键名保留
- 目录不可写时**连接仍然可用**，只是不记录（不会因为存储故障挡住运维）
- 会话被强杀（未正常断开）时，`meta.json` 没有 `endedAt`，历史里显示 **异常退出**

---

## 6. 历史与回放

左侧「历史会话」面板：

| 元素 | 作用 |
|---|---|
| 时间 · N 行 · 正常/异常退出 | 该次会话的摘要 |
| **刷新** | 重新读取索引 |
| **导出报告** | 把该设备全部历史会话渲染成 PNG + PDF |
| 点任意一条 | 右侧打开**只读回放**（按原始字节重放，颜色保留；回放期无法向设备发送任何数据） |

回放头部显示：设备、开始时间、行数、关闭原因。

---

## 7. 报告

点「导出报告」后，文件写入 `~/.coterm/reports/`：

- `report-<时间戳>.png` —— 长图（约 1100×1400，随内容增高）
- `report-<时间戳>.pdf` —— A4，适合直接贴进故障报告

报告里保留行号与高亮配色。当前粒度是"**该设备全部历史会话一份报告**"（片段选择尚未做，见限制）。

---

## 7.5 五分钟体验清单（建议按顺序试）

1. **连一台设备**：填 IP/端口/账号 → 点「连接」。连上后 banner、提示符会自动出现（不需要敲回车）。
2. **打字回显**：随便敲几个字符（先别回车），字符应立刻出现；按 Backspace 应能退掉。
3. **方向键**：按 ↑ 应召回上一条命令（路由器历史）。
4. **复制**：鼠标拖选几行 → 选中区域保持高亮 → `Ctrl+Shift+C` 复制。
5. **粘贴**：`Ctrl+V` 粘贴一条命令，应直接出现在输入行，回车即执行。
6. **长输出**：跑一条输出很大的命令（如 `show isis adj`）。观察：不再卡顿、行号与时间戳逐行对齐、滚动跟手。
7. **上翻**：滚轮往上翻，新输出不会把你拽回底部；回到底部继续跟随。
8. **历史**：点「断开」→ 左侧「历史会话」出现一条"正常 · N 行"→ 点它，右侧只读回放。
9. **报告**：点「导出报告」→ 提示 `已导出：report-*.png / report-*.pdf`，文件在 `~/.coterm/reports/`。

## 8. 从源码运行（开发）

```bash
npm install          # 首次
node scripts/build.mjs
node_modules/electron/dist/electron --no-sandbox out/app/main.cjs
```

**本机注意**（`$HOME` 只读时）：必须给 Electron 一个可写的家目录与 XDG 目录，否则表现为"启动即闪退 / 窗口空白"：

```bash
HOME=$PWD/.cache/home \
XDG_CONFIG_HOME=$PWD/.cache/xdg-config \
XDG_CACHE_HOME=$PWD/.cache/xdg-cache \
node_modules/electron/dist/electron --no-sandbox out/app/main.cjs
```

打包：

```bash
HOME=$PWD/.cache/home ELECTRON_CACHE=$PWD/.cache/electron \
XDG_CONFIG_HOME=$PWD/.cache/xdg-config XDG_CACHE_HOME=$PWD/.cache/xdg-cache \
node scripts/package.mjs
# 产物：out/dist/CoTerm-0.1.0-linux-x64.tar.gz
```

测试：

```bash
npx vitest run          # 单元 + 集成
npx eslint .
npx playwright test     # E2E（需 DISPLAY 与上面那组 env）
```

真机验收（只读命令）：

```bash
# ZTE
COTERM_HOST=… COTERM_PORT=… COTERM_USER=… COTERM_PASS=… npx vitest run scripts/accept-zte.test.ts
# 华为
COTERM_HW_HOST=… COTERM_HW_PORT=… COTERM_HW_USER=… COTERM_HW_PASS=… npx vitest run scripts/accept-zte.test.ts
```

---

## 9. 常见问题

| 现象 | 原因与处理 |
|---|---|
| 启动闪退 / 白屏 | `$HOME` 不可写（Electron 要写 `XDG_CONFIG_HOME`）。用 `CoTerm.sh`，或按第 8 节设 env |
| 点连接提示 `No handler registered` | 初始化失败（早期版本插件阻塞导致）。已修复；若复现请看控制台 `CoTerm 初始化失败` |
| SSH 连不上，报 host key | 没勾"信任该主机指纹"——这是故意的，防止中间人 |
| SSH 握手失败 | 设备太老：勾"允许老算法" |
| 连上但屏幕空白 | 多为原始流订阅晚于数据（已在 M3 修）；若复现请记录设备型号 |
| 打字有重影/双字符 | 设备没回显而客户端也不该本地回显——目前设计是服务端回显；请反馈设备型号 |
| 历史里没有记录 | `COTERM_DATA_DIR` / `~/.coterm` 不可写，或连上后立刻被杀 |
| 报告是空的 | 导出只包含**已关闭**且有行的会话；异常退出的会话也会包含，但行数为 0 时内容为空 |
| 高亮不生效 | 检查 `rules.json` 语法；插件起不来时应用仍可用，只是不高亮（右侧面板会显示"暂无命中"） |

---

## 10. 当前限制（别踩坑）

1. 设备列表**未持久化**：每次启动要重新填主机/账号（会话记录是持久化的）。
2. **断线重连**未接到界面：断开后请重新连接一次。
3. **Cisco** 无真机档案；SSH 仅经进程内假服务端验证，未对真机验证。
4. 报告**不能选片段**：无法只导出"某几条命令"。
5. 多分屏每个 pane 独立会话；关闭 pane 目前不会自动断开（请先点"断开"）。
6. 行内着色依赖 xterm 的 proposed API（`allowProposedApi: true`），升级 xterm 时需回归验证。
7. 字符集默认 `utf-8`；老设备中文可在「高级选项 → 字符集」选 `GBK`/`Big5`（在会话入口做增量转码，跨 TCP 分包安全）。`GB18030` 的 4 字节生僻字暂未覆盖。

---

## 11. AI 接入（MCP，面向 Agent）

CoTerm 内置一个 **MCP（Model Context Protocol）HTTP server**，让外部 Agent（opencode、Claude 等）能原生操作终端；人类在同一界面里能看到 AI 的每一步。

### 11.1 启动与发现

- 应用启动即在 `127.0.0.1` 上监听一个随机端口的 MCP 端点，并把发现信息写到 `~/.coterm/mcp.json`（权限 `0600`）：
  ```json
  { "url": "http://127.0.0.1:52345/mcp", "token": "…", "pid": 1234, "startedAt": "…" }
  ```
- 关闭 AI 接入：启动前设 `COTERM_DISABLE_MCP=1`。

### 11.2 客户端配置

- 传输：**streamable HTTP**，地址为 `mcp.json` 里的 `url`；鉴权头 `Authorization: Bearer <token>`；协议 MCP（`initialize` / `tools/list` / `tools/call`）。
- **opencode 推荐配置（本地代理，自动适应 CoTerm 重启端口/token 轮换）**：
  ```bash
  # 先启动 CoTerm，再执行（会写入 ~/.config/opencode/opencode.jsonc 的 mcp.coterm 并验证）
  node scripts/setup-opencode-mcp.mjs --check
  ```
  然后**重启 opencode**；工具列表会出现 22 个 `coterm_*` 工具。原理、字段、技术难点、故障排查与变更同步约定详见 **`docs/OPENCODE_MCP.md`**。
- 其他 MCP 客户端可直接读取 `${COTERM_DATA_DIR:-$HOME/.coterm}/mcp.json` 作为 remote MCP（`url` + Bearer token）；注意每次 CoTerm 重启端口/token 会轮换，或用 `COTERM_MCP_PORT`/`COTERM_MCP_TOKEN` 固定。

### 11.3 工具集

| 工具 | 作用 |
|---|---|
| `coterm_list_sessions` | 列出活动会话（含 `sessionId` / `windowId` / `title`，同名窗口可用 `windowId` 区分） |
| `coterm_list_devices` | 列出会话库中已保存的设备/会话（不含密码） |
| `coterm_open_session` | 按名称或 `deviceId` 打开一个已保存会话（自动用保存凭据），并在 CoTerm 窗口显示实时终端 |
| `coterm_open_sessions` | 一次并行打开多个已保存会话（`names`/`deviceIds`，最多 200 个），批量返回每个会话结果 |
| `coterm_connect` | 按连接参数连设备，返回 `sessionId`；可带 `continuedFrom` 续接上一段会话记录；也会在 CoTerm 窗口显示终端 |
| `coterm_send_command` | 下发命令并等待提示符，返回 `{status, output}`；支持 `sessionId` 或 `windowId` |
| `coterm_start_command` | 异步下发长耗时命令并立即返回 `cmdId`（`timeoutMs=0` 不限时） |
| `coterm_wait_command` | 等待异步命令完成或返回进度快照（`timeoutMs=0` 立即取快照） |
| `coterm_cancel_command` | 取消运行中/排队中的异步命令 |
| `coterm_send_commands` | 向多个窗口并发下发命令（最多 200 个目标，默认并发 8、最大并发 32），返回逐窗口独立结果与 `windowId` |
| `coterm_start_commands` | 向多个窗口并发启动异步命令并返回各自 `cmdId` |
| `coterm_wait_commands` | 并发等待多个窗口的异步命令完成或返回进度快照 |
| `coterm_cancel_commands` | 并发取消多个窗口的异步命令 |
| `coterm_read_lines` | 按行号增量读取输出 |
| `coterm_get_events` | 按 seq 增量拉取事件（行/命令/错误/断开/审批） |
| `coterm_resize` | 调整行列数 |
| `coterm_disconnect` | 断开会话 |
| `coterm_list_approvals` | 列出待人工确认的危险命令 |
| `coterm_resolve_approval` | 批准 / 拒绝待确认命令 |
| `coterm_get_trajectory` | 按条件查询轨迹（设备/时间/关键词/类型） |
| `coterm_search_trajectory` | 按关键字搜索轨迹 |
| `coterm_summary_trajectory` | 轨迹摘要（命令/文件路径/错误 Top） |
| `coterm_activity_graph` | 工程活动图谱：终端会话/命令/文件/审批/意图 + Git/Dagu/PostgreSQL 外部节点与关系 |
| `coterm_activity_swimlanes` | 多源活动泳道（终端会话 + Git 仓库 / Dagu DAG / PostgreSQL 数据库） |
| `coterm_activity_intents` | 意图识别（终端操作意图 + 代码提交/工作流执行/数据库活动） |

> 说明：未启用轨迹时基础工具为 19 个；启用轨迹（默认）再增加 3 个轨迹与活动工具，共 22 个。批量工具单次最多 200 个目标、并发度默认 8、上限 32。

### 11.4 人机共视（人类看得到 AI 的操作）

- 终端左侧行号栏对 **AI 下发的命令**显示紫色 `AI` 标记；命令回显与输出照常进入会话记录（可回放）。
- 每个终端窗口在窗格标题栏显示短窗口标识（`W…`），同一会话名/设备多开时也能区分；AI 面板的每条命令、并发任务卡片与终端事件均标注 `windowId` / 窗口名。
- 底部状态栏 **「AI」** 按钮打开右侧「AI 活动」面板：按时间列出 AI/Agent 的每条命令与操作（含 agent 名、下发窗口与**操作意图**）；支持并发批量下发，按窗口展示运行中/完成/失败/取消状态、耗时与输出预览。
- **操作意图**：MCP 写操作/命令工具支持可选 `intent`（简短精炼，建议 ≤20 字；超长 40 字自动截断；缺省生成“执行终端命令”等精简回退）和 `agentName`；批量命令支持顶层意图与 `targets[].intent` 逐项覆盖。面板中命令卡展示“意图 + 命令”，打开/连接/断开/调整尺寸/审批等操作展示“意图 + 操作名”，不记录只读/轮询类调用以免刷屏。
- **危险命令拦截**：AI 下发命中名单的命令（默认 `reload / reboot / reset / format / delete / undo / erase / shutdown / write erase / commit / no ...`）时不会立即发送，面板弹出确认卡；人类点「执行」才发送，点「拒绝」或超时（60s）则丢弃。有待确认时按钮高亮并自动展开面板。

> Agent 名与操作意图由请求方自报（写操作/命令工具的 `agentName` / `intent`）。MVP 为单 token 单身份，细粒度多 Agent 权限与 `~/.coterm/policy.json` 自定义名单为后续能力。

## 12. 轨迹与工程活动图谱（时间线 / 图谱 / 摘要）

### 12.1 前端查看

1. 正常连接设备并执行命令 / 传文件（SFTP/FTP）；也可配置 Git / Dagu / PostgreSQL 数据源（见 12.3）；
2. 点底部状态栏 **「轨迹」**，打开右侧轨迹面板；图谱已整合进轨迹面板，不再作为独立底部入口；
3. 轨迹面板顶部可在 **时间线 / 图谱 / 摘要** 三个视图间切换：
   - **时间线**：按设备、类型、时间范围（1 分钟 / 15 分钟 / 1 小时 / 24 小时 / 全部）和关键字筛选，支持实时刷新与点击条目回放会话；
   - **图谱**：内嵌工程活动视图，可切换泳道/图谱，并按设备、时间范围、操作者（人工 / AI）、来源（终端 / Git / Dagu / PostgreSQL）、类型（命令 / 文件 / 审批 / 外部活动）筛选；统计栏显示各数据源状态与条数（不可用会标红并悬停显示原因）；
   - **摘要**：命令/文件路径/错误 Top、小时分布与总量统计；
4. 图谱两种视图：
   - **泳道**：终端每个会话一条横向时间线，Git 仓库 / Dagu DAG / PostgreSQL 数据库各一条外部泳道；命令=圆点、文件=方块、审批=菱形、外部活动=彩色菱形（Git 橙 / Dagu 紫 / PostgreSQL 青）；AI 操作带紫边；泳道上叠加**意图时间带**；
   - **图谱**：节点=会话/泳道/命令/文件/审批/外部活动/意图，关系边=会话上下文、活动时序、文件路径枢纽（跨会话上传/下载自动连链）、意图归属、审批关联；
5. 点击节点/活动 → 详情区：**数据源、时间戳、操作者、上下文、操作、引用/状态/详情/指标、命令/路径/字节/耗时/错误、意图与证据、关联节点**；终端会话可点 **「打开会话回放」** 查看该会话记录；
6. 意图识别 chips 可点选查看意图详情（终端配置下发/备份、日志采集、连通性排障、脚本执行、文件传输、设备巡检、通用操作；外部来源的代码提交、工作流执行、数据库活动）。

> 终端活动来自 `trajectory.jsonl`（启动时自动恢复历史）；外部活动按配置实时采集 Git log、Dagu API 与 PostgreSQL 查询结果。

### 12.2 后端 / Agent 查看

- **IPC**（渲染层）：`window.coterm.activityGraph(q)`、`activitySwimlanes(q)`、`activityIntents(q)`；
  `q = { deviceId?, since?, until?, q?, limit? }`。
- **MCP**（Agent，需开启 MCP 接入）：`coterm_activity_graph`、`coterm_activity_swimlanes`、`coterm_activity_intents`，参数同上并支持 `compact`；默认 `limit` 分别为 50/50/100，`coterm_activity_graph` 默认 `compact=true`（省去节点 `evidence`/边 `id`，需要完整结构传 `compact:false`）；返回包含终端与外部来源的节点/边/意图 JSON。多会话打开用 `coterm_open_sessions({names,deviceIds})` 并行执行；多窗口命令下发用 `coterm_send_commands` / `coterm_start_commands` / `coterm_wait_commands` / `coterm_cancel_commands`（单次最多 200 目标，默认并发 8、最大 32，支持 `sessionId` 与 `windowId`）。
- **服务层**：`TrajectoryService.activityGraph / activitySwimlanes / activityIntents` + `ActivitySourcesService.collect`。
- **原始数据**：`<dataDir>/trajectory.jsonl`（每行一个事件，可外部分析）。

### 12.3 多源采集配置（Git / Dagu / PostgreSQL）

可选配置 `<dataDir>/activity-sources.json`（缺省 `~/.coterm/activity-sources.json` 或 `$COTERM_DATA_DIR/activity-sources.json`）：

```json
{
  "git": { "repos": ["/path/to/repo"], "limit": 50 },
  "dagu": { "baseUrl": "http://127.0.0.1:33698", "limit": 50 },
  "postgres": {
    "name": "team-db",
    "dsn": "postgresql://user:password@host:5432/db",
    "psqlPath": "psql",
    "query": "SELECT EXTRACT(EPOCH FROM query_start)*1000 AS t, state AS operation, query AS label, application_name AS actor, pid::text AS ref, datname AS database FROM pg_stat_activity WHERE pid <> pg_backend_pid()",
    "limit": 50
  }
}
```

- **Git**：默认采集当前工作目录（或其所在 Git 仓库）；可用 `git.repos` 指定多个仓库，或 `COTERM_GIT_REPOS`（路径分隔符分隔）。采集提交哈希、作者、时间、文件数/增删行。
- **Dagu**：默认从 `COTERM_DAGU_URL` 或 `~/.config/dagu/config.yaml` 的 `host`/`port` 推导 API 地址，请求 `/api/v1/dag-runs`；采集 DAG 名、runId、状态、触发方式、开始/结束/耗时。
- **PostgreSQL**：设置 `COTERM_PG_DSN` 或 `postgres.dsn`，通过 `psql` CLI 执行只读查询；默认查询 `pg_stat_activity`，也可用 `postgres.query` 自定义（需返回 `t/operation/label/actor/ref/database/status` 等列，可带 `duration_ms`/`endT`）。本机无 `psql` 时该来源显示不可用，不影响其它来源。
- 每个来源可单独 `"enabled": false` 关闭；设置环境变量 `COTERM_ACTIVITY_SOURCES=off` 可整体关闭外部采集。采集结果短时缓存（约 1.5s），并自动按查询时间范围过滤。

## 13. 插件管理（独立标签页，含原生高亮插件）

- 入口：窗格 **工具 ▾ → 插件管理**，或底部状态栏 **「插件」**，打开 **插件标签页**。
- 能力：查看插件列表（原生/第三方、状态、能力、描述）、**安装插件…**（选择插件目录）、**重载**、**启用/禁用**、**卸载**（第三方）、**查看规则**。
- 内置 **正则高亮**（`highlighter-rules`）是 CoTerm 的**原生插件用例**：按正则规则在终端行内标注重点；可禁用但不可卸载。
- 用户插件安装到 `~/.coterm/plugins/<id>`；启用状态持久化在 `~/.coterm/plugins.json`。
- **插件开发规则**：见 `plugins/PLUGIN_GUIDE.md`（`plugin.json` 清单、行 JSON-RPC 协议、`initialize` 返回规则、目录结构、安装方式）。插件是独立子进程，崩溃不影响终端。

## 14. 布局：会话栏吸附/完全隐藏、纯净窗口模式、标签切换

- **会话栏三态**：标签栏左侧 **☰** 按钮循环切换：停靠 → 吸附为 16px 细条（移入/点击临时展开，浮层里「固定」恢复停靠）→ 完全隐藏（0 宽度，无细条）→ 显示。侧栏顶部也有 **吸附 / 隐藏** 按钮。
- **标签切换**：**Alt+[** / **Alt+]** 左右循环切换标签（应用菜单「窗口 → 上一个/下一个标签」等效）。分屏场景会记住每个标签上次聚焦的窗格，切回后恢复分屏布局与键盘焦点。
- **纯净窗口模式**：点状态栏 **「纯净」**、窗格 **视图 ▾ → 纯净窗口模式**，或快捷键 **Ctrl+Shift+Z**；会隐藏会话栏、标签栏、窗格工具栏、右侧面板与状态栏，只保留终端内容。右上角 **「退出纯净模式」** 或再次 Ctrl+Shift+Z 退出。
- **高亮渲染**：高亮规则由插件下发到渲染层，在本地直接匹配 xterm 实际缓冲区可见行并以 decoration 渲染（实时会话与历史回放共用；快速刷屏/滚动稳定；插件启停/重载后自动刷新规则）。



## 15. 查找、快捷键、性能与历史

- **窗口查找**：`Ctrl+F`（可自定义）打开查找条，在当前缓冲区中大小写不敏感查找（上限 20000 匹配，超出显示 `+`）；视口内所有匹配着色（当前匹配高亮、其它匹配暗色）、显示当前匹配预览片段、右侧滚动条显示匹配分布与当前匹配位置；Enter/Shift+Enter 或 ↑↓ 跳转并选中。
- **快捷键设置**：底部 **「设置」** 或 **视图 ▾ → 快捷键设置** 打开标签页，可修改/重置全部快捷键（标签切换、分屏、关闭窗格、复制/粘贴、查找、清屏、纯净模式），立即生效并同步菜单显示。
- **大段粘贴**：粘贴 >32 字节多行文本自动分块（2KB/2ms，换行边界切分）发送，显示进度并可随时停止；10 万行可连续发送。
- **海量输出与长时历史**：详见 `docs/PERFORMANCE_HISTORY.md`（背压流控、行号尾对齐、缓冲上限、滚动缓冲 2 万行与磁盘历史回放）。
- **Agent 集成**：见 `docs/AGENT_INTEGRATION.md`（MCP 原理/工具集）与 `docs/OPENCODE_MCP.md`（opencode 加载 CoTerm MCP 的完整配置、技术难点与排障）。

## 16. 连接行为与断开重连

- 连接后 CoTerm **不会自动向设备发送任何终端命令**：不做分页关闭/时钟/宽度探测；遇到 `---- More ----` 不自动翻页（由用户自行按空格）；窗口尺寸变化只做 SSH/PTY 窗口协商，不发送 `terminal width` 等命令。
- 远端断开时**不会定时自动重连**：当前终端画面与历史输出会保留，显示「连接已断开」提示；在终端里按回车（或点「重新连接」）即可重连，新会话输出追加在原画面下方（带 `── 已重新连接 ──` 分隔），行号继续递增、高亮继续生效。设备掉电/重启、TCP 重置、手动重连等场景都走同一套保留衔接逻辑。
- **记录/历史/回放也按会话链衔接**：同窗格重连时新段通过 `continuedFrom` 关联上一段（同一 `rootSessionId`），左侧历史会话只显示一条逻辑会话（行数累计），打开回放会把各段原始流按时间拼接并插入「已重新连接」分隔符，语义行号连续；导出报告同样包含整条链。
- 行号列已加宽，支持大行号不被裁切；刚连接尚未产生记录时也会按缓冲区逻辑行显示行号。
