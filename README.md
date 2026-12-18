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

[简体中文](README.zh-CN.md) | **English** | [日本語](README.ja.md) | [한국어](README.ko.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [Español](README.es.md) | [Русский](README.ru.md)

CoTerm is an AI-native desktop terminal. It supports SSH / Telnet / serial console / local shell / FTP / SFTP and ships with a built-in **MCP (Model Context Protocol) server**, so humans and AI agents can work in the same terminal session. It also provides session recording and replay, report export, syntax-highlighting plugins, operation intents and a trajectory / activity graph.

<p align="center">
  <img src="docs/img/coterm-ai-panel.png" alt="CoTerm terminal with AI activity panel" width="100%">
</p>
<p align="center">
  <img src="docs/img/coterm-terminal.png" alt="CoTerm terminal" width="49%">
  <img src="docs/img/coterm-trajectory.png" alt="CoTerm trajectory timeline" width="49%">
</p>

## Features

![CoTerm features](assets/branding/features.png)

- **Multi-protocol connectivity**: SSH (legacy algorithms, private-key login, host fingerprint verification), Telnet, serial console, local shell; FTP/SFTP file transfer.
- **Device awareness**: automatically detects ZTE ZXR10 / Huawei VRP / generic device prompts, disables paging, and handles device echo and character sets (UTF-8 / GBK / Big5).
- **Terminal experience**: tabs and split panes, xterm.js rendering, line numbers and timestamps, search, alternate screen, reconnection, CJK support and missing-glyph fallback.
- **Session recording & replay**: raw byte stream + structured transcript persisted to disk, read-only replay of past sessions, export to PNG / PDF / HTML reports.
- **AI-native (MCP)**: embedded local MCP server (only `127.0.0.1`, Bearer token) exposing 22 `coterm_*` tools — parallel session opening, batched commands across up to 200 windows, async long-running commands, operation-intent and agent labels, human approval and full audit trails; sessions opened by an AI appear live in the CoTerm window.
- **Trajectory & activity graph**: timeline, graph and summary views over sessions, commands, files, approvals and intents, unified with Git, Dagu and PostgreSQL sources.
- **Plugins & highlighting**: native highlighting plugin with Tabby rule import; plugins run isolated in a separate host process.

## Repository structure

| Path | Description |
|---|---|
| `packages/core` | Electron-independent core: sessions, device profiles, VT/line splitting, transcript, executor, safety policies, preflight checks |
| `packages/app-main` | Electron main process: IPC, session management, recording, MCP server, trajectory, activity graph, plugin management |
| `packages/app-renderer` | React renderer: terminal tabs, sidebar, search, AI activity panel, graph views |
| `packages/transport-*` | Transport implementations: `ssh`, `telnet`, `serial`, `local`, `ftp` |
| `packages/plugin-sdk` / `plugin-host` | Plugin protocol and isolated host |
| `packages/record` / `report` | Session recording, redaction, replay reading, report export |
| `packages/test-fixtures` | Fake device servers and replay fixtures |
| `plugins/` | Built-in plugins (highlighting rules) and plugin development guide |
| `scripts/` | Build, packaging, connectivity acceptance, MCP proxy and client setup scripts |
| `e2e/` | Playwright + Electron end-to-end tests |

## Quick start

Requirements: Node.js ≥ 20, npm; Linux x86_64 (glibc ≥ 2.28, X11, for running Electron).

```bash
git clone https://github.com/GodDragonStr/CoTerm.git
cd CoTerm
npm install
npm start
```

Or use the one-shot script (handles read-only `$HOME` and other restricted environments automatically):

```bash
sh scripts/quickstart.sh
```

Packaging:

```bash
npm run package
# output: out/dist/CoTerm-0.1.0-linux-x64.tar.gz
```

## Testing

```bash
npm test            # Vitest: unit + integration
npm run lint        # ESLint
npx playwright test # Electron E2E (requires X11/DISPLAY and a build)
```

Acceptance tests that need real devices are enabled via environment variables (skipped when unset), for example:

```bash
COTERM_HOST=… COTERM_PORT=… COTERM_USER=… COTERM_PASS=… npx vitest run scripts/accept-zte.test.ts
```

## Documentation

- [User manual](docs/USAGE.md) (Chinese)
- [Agent / MCP integration](docs/AGENT_INTEGRATION.md) (Chinese)
- [opencode MCP guide](docs/OPENCODE_MCP.md) (Chinese)
- [Performance and data boundaries](docs/PERFORMANCE_HISTORY.md) (Chinese)
- [Plugin development guide](plugins/PLUGIN_GUIDE.md) (Chinese)

## Security

- The MCP server listens only on a random port on `127.0.0.1`, authenticates with a random Bearer token, and writes its discovery file to `<dataDir>/mcp.json` (mode `0600`). Never commit the token or expose it publicly.
- Dangerous commands are blocked by policy and require human approval; agents cannot bypass this.
- Passwords are only persisted when the user explicitly chooses "remember password", and are encrypted with Electron `safeStorage`.
- See [SECURITY.md](SECURITY.md) for vulnerability reporting.

## Contributing

Issues and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first.

## Brand assets

App icons live in [`assets/icons`](assets/icons). Logo lockups, banners and social preview images live in [`assets/branding`](assets/branding) — see the [brand guide](assets/branding/README.md).

## License

[MIT](LICENSE) © 2026 Hairui Gao

CoTerm is an independent open-source project and is not affiliated with or endorsed by ZTE, Huawei or any other vendor; all vendor names and trademarks belong to their respective owners.

