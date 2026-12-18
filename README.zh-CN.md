![CoTerm — Super AI Terminal](assets/branding/banner.png)

# CoTerm · Super AI Terminal

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A520-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Electron](https://img.shields.io/badge/Electron-30-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![MCP](https://img.shields.io/badge/MCP-ready-6E56CF)](https://modelcontextprotocol.io/)
[![Version](https://img.shields.io/badge/version-0.1.0-blue)](https://github.com/GodDragonStr/CoTerm/releases)
[![Platform](https://img.shields.io/badge/platform-Linux%20x86__64-lightgrey)](https://github.com/GodDragonStr/CoTerm)
[![GitHub stars](https://img.shields.io/github/stars/GodDragonStr/CoTerm?style=social)](https://github.com/GodDragonStr/CoTerm/stargazers)

**简体中文** | [English](README.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [Español](README.es.md) | [Русский](README.ru.md)

CoTerm 是一个 AI 原生桌面终端：支持 SSH / Telnet / 串口 / 本地 Shell / FTP / SFTP，内置 **MCP（Model Context Protocol）服务**，让人和 AI Agent 在同一个终端会话里协同工作；同时提供会话录制与回放、报告导出、语法高亮插件、操作意图与轨迹 / 工程活动图谱。

> **English:** CoTerm is an AI-native desktop terminal built on Electron and xterm.js. It supports SSH, Telnet, serial consoles, local shells and FTP/SFTP, records and replays sessions, and ships with a local MCP server so AI agents can drive the same terminal a human is watching — with dangerous-command approval and full audit trails.

<p align="center">
  <img src="docs/img/coterm-ai-panel.png" alt="CoTerm 终端与 AI 活动面板" width="100%">
</p>
<p align="center">
  <img src="docs/img/coterm-terminal.png" alt="CoTerm 终端" width="49%">
  <img src="docs/img/coterm-trajectory.png" alt="CoTerm 轨迹时间线" width="49%">
</p>

## 特性

![CoTerm features](assets/branding/features.png)

- **多协议连接**：SSH（含老算法、私钥登录、主机指纹确认）、Telnet、串口 Console、本地 Shell；FTP/SFTP 文件传输。
- **设备感知**：自动识别 ZTE ZXR10 / Huawei VRP / 通用设备提示符，自动关闭分页，处理设备回显与字符集（UTF-8 / GBK / Big5）。
- **终端体验**：多标签与分屏、xterm.js 渲染、行号与时间戳、查找、备用屏、断线重连、CJK 与缺字形降级。
- **会话记录与回放**：原始字节流 + 结构化 transcript 落盘，历史会话只读回放，支持导出 PNG / PDF / HTML 报告。
- **AI 原生（MCP）**：主进程内嵌本地 MCP Server（仅 `127.0.0.1`，Bearer Token），提供 22 个 `coterm_*` 工具——并行打开会话、最多 200 个窗口批量/异步命令、操作意图与 Agent 名称标注、人工审批与完整审计轨迹；AI 打开的会话实时显示在 CoTerm 窗口中。
- **轨迹与工程活动图谱**：时间线 / 图谱 / 摘要三种视图，汇聚会话、命令、文件、审批与意图，并接入 Git、Dagu、PostgreSQL 数据源。
- **插件与高亮**：原生高亮插件，支持导入 Tabby 规则；插件通过独立 host 进程隔离运行。

## 仓库结构

| 路径 | 说明 |
|---|---|
| `packages/core` | 与 Electron 解耦的核心：会话、设备档案、VT/行切分、transcript、执行器、安全策略、预检 |
| `packages/app-main` | Electron 主进程：IPC、会话管理、录制、MCP 服务、轨迹、活动图谱、插件管理 |
| `packages/app-renderer` | React 渲染层：终端标签页、侧栏、查找、AI 活动面板、图谱视图 |
| `packages/transport-*` | 传输实现：`ssh`、`telnet`、`serial`、`local`、`ftp` |
| `packages/plugin-sdk` / `plugin-host` | 插件协议与隔离宿主 |
| `packages/record` / `report` | 会话录制、脱敏、回放读取、报告导出 |
| `packages/test-fixtures` | 假设备服务端与回放夹具 |
| `plugins/` | 内置插件（高亮规则）与插件开发指南 |
| `scripts/` | 构建、打包、连通性验收、MCP 代理与客户端配置脚本 |
| `e2e/` | Playwright + Electron 端到端测试 |

## 快速开始

环境要求：Node.js ≥ 20、npm；Linux x86_64（glibc ≥ 2.28、X11，用于运行 Electron）。

```bash
git clone https://github.com/GodDragonStr/CoTerm.git
cd CoTerm
npm install
npm start
```

也可以使用一键脚本（自动处理只读 `$HOME` 等受限环境）：

```bash
sh scripts/quickstart.sh
```

打包：

```bash
npm run package
# 产物：out/dist/CoTerm-0.1.0-linux-x64.tar.gz
```

## 测试

```bash
npm test            # Vitest：单元 + 集成
npm run lint        # ESLint
npx playwright test # Electron E2E（需要 X11/DISPLAY 与已构建产物）
```

需要真实设备的验收用例通过环境变量开启（未设置时自动跳过），例如：

```bash
COTERM_HOST=… COTERM_PORT=… COTERM_USER=… COTERM_PASS=… npx vitest run scripts/accept-zte.test.ts
```

## 文档

- [使用手册](docs/USAGE.md)
- [Agent / MCP 集成](docs/AGENT_INTEGRATION.md)
- [opencode MCP 接入指南](docs/OPENCODE_MCP.md)
- [性能与数据边界](docs/PERFORMANCE_HISTORY.md)
- [插件开发指南](plugins/PLUGIN_GUIDE.md)

## 安全说明

- MCP 服务只监听 `127.0.0.1` 的随机端口，使用随机 Bearer Token 鉴权，发现文件写入 `<dataDir>/mcp.json`（权限 `0600`）；请勿将 Token 提交到仓库或暴露到公网。
- 危险命令由策略拦截并等待人工审批，Agent 不能绕过。
- 密码仅在用户显式选择“记住密码”时落盘，并使用 Electron `safeStorage` 加密。
- 漏洞报告方式见 [SECURITY.md](SECURITY.md)。

## 参与贡献

欢迎提交 Issue 与 Pull Request，请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 品牌素材

应用图标位于 [`assets/icons`](assets/icons)，Logo、横幅与社交预览图位于 [`assets/branding`](assets/branding)；详见[品牌指南](assets/branding/README.md)。

## 许可证

[MIT](LICENSE) © 2026 Hairui Gao

CoTerm 是独立开源项目，与 ZTE、Huawei 等厂商无隶属或背书关系；文中提及的厂商名称与商标归各自所有者所有。

> 本文为中文译本；默认主版本为 [English README](README.md)。
