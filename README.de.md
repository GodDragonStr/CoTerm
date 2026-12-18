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

[简体中文](README.zh-CN.md) | [English](README.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | **Deutsch** | [Français](README.fr.md) | [Español](README.es.md) | [Русский](README.ru.md)

CoTerm ist ein KI-natives Desktop-Terminal. Es unterstützt SSH / Telnet / serielle Konsole / lokale Shell / FTP / SFTP und enthält einen integrierten **MCP-Server (Model Context Protocol)**, sodass Menschen und KI-Agenten in derselben Terminal-Sitzung zusammenarbeiten können. Hinzu kommen Sitzungsaufzeichnung und -wiedergabe, Berichtsexport, Syntax-Highlighting-Plugins, Betriebsabsichten und eine Trajektorie-/Aktivitätsansicht.

<p align="center">
  <img src="docs/img/coterm-ai-panel.png" alt="CoTerm-Terminal mit KI-Aktivitätsbereich" width="100%">
</p>
<p align="center">
  <img src="docs/img/coterm-terminal.png" alt="CoTerm-Terminal" width="49%">
  <img src="docs/img/coterm-trajectory.png" alt="CoTerm-Trajektorien-Timeline" width="49%">
</p>

## Funktionen

![CoTerm features](assets/branding/features.png)

- **Multi-Protokoll-Verbindungen**: SSH (alte Algorithmen, Schlüssel-Login, Prüfung des Host-Fingerprints), Telnet, serielle Konsole, lokale Shell; FTP/SFTP-Dateiübertragung.
- **Geräteerkennung**: erkennt Prompts von ZTE ZXR10 / Huawei VRP / generischen Geräten automatisch, deaktiviert Paging und behandelt Geräte-Echo sowie Zeichensätze (UTF-8 / GBK / Big5).
- **Terminal-Erlebnis**: Tabs und geteilte Ansichten, xterm.js-Darstellung, Zeilennummern und Zeitstempel, Suche, Alternate Screen, Wiederverbindung, CJK-Unterstützung und Glyphen-Fallback.
- **Sitzungsaufzeichnung & -wiedergabe**: Rohbytes + strukturiertes Transkript werden gespeichert, frühere Sitzungen schreibgeschützt wiedergegeben und als PNG- / PDF- / HTML-Bericht exportiert.
- **KI-nativ (MCP)**: lokaler MCP-Server im Hauptprozess (nur `127.0.0.1`, Bearer-Token) mit 22 `coterm_*`-Werkzeugen – paralleles Öffnen von Sitzungen, Befehle im Batch über bis zu 200 Fenster, asynchrone Langläufer, Betriebsabsichts- und Agent-Kennzeichnung, menschliche Freigabe und vollständige Audit-Spur; von einer KI geöffnete Sitzungen erscheinen live im CoTerm-Fenster.
- **Trajektorie & Aktivitätsgraph**: Timeline-, Graph- und Zusammenfassungsansicht über Sitzungen, Befehle, Dateien, Freigaben und Absichten – vereint mit Git-, Dagu- und PostgreSQL-Quellen.
- **Plugins & Highlighting**: natives Highlighting-Plugin mit Import von Tabby-Regeln; Plugins laufen isoliert in einem eigenen Host-Prozess.

## Repository-Struktur

| Pfad | Beschreibung |
|---|---|
| `packages/core` | Electron-unabhängiger Kern: Sitzungen, Geräteprofile, VT/Zeilenaufteilung, Transkript, Executor, Sicherheitsrichtlinien, Vorabprüfungen |
| `packages/app-main` | Electron-Hauptprozess: IPC, Sitzungsverwaltung, Aufzeichnung, MCP-Server, Trajektorie, Aktivitätsgraph, Plugin-Verwaltung |
| `packages/app-renderer` | React-Renderer: Terminal-Tabs, Seitenleiste, Suche, KI-Aktivitätsbereich, Graphansichten |
| `packages/transport-*` | Transportimplementierungen: `ssh`, `telnet`, `serial`, `local`, `ftp` |
| `packages/plugin-sdk` / `plugin-host` | Plugin-Protokoll und isolierter Host |
| `packages/record` / `report` | Sitzungsaufzeichnung, Maskierung, Wiedergabe-Lesen, Berichtsexport |
| `packages/test-fixtures` | Simulierte Geräteserver und Wiedergabe-Fixtures |
| `plugins/` | Integrierte Plugins (Highlighting-Regeln) und Plugin-Entwicklungsleitfaden |
| `scripts/` | Build-, Paket-, Verbindungstest-, MCP-Proxy- und Client-Setup-Skripte |
| `e2e/` | Playwright- + Electron-End-to-End-Tests |

## Schnellstart

Voraussetzungen: Node.js ≥ 20, npm; Linux x86_64 (glibc ≥ 2.28, X11 zum Ausführen von Electron).

```bash
git clone https://github.com/GodDragonStr/CoTerm.git
cd CoTerm
npm install
npm start
```

Alternativ das Ein-Kommando-Skript verwenden (behandelt ein schreibgeschütztes `$HOME` und ähnliche eingeschränkte Umgebungen automatisch):

```bash
sh scripts/quickstart.sh
```

Paketierung:

```bash
npm run package
# Ergebnis: out/dist/CoTerm-0.1.0-linux-x64.tar.gz
```

## Tests

```bash
npm test            # Vitest: Unit + Integration
npm run lint        # ESLint
npx playwright test # Electron-E2E (benötigt X11/DISPLAY und einen Build)
```

Abnahmetests mit realen Geräten werden über Umgebungsvariablen aktiviert (ohne sie werden sie übersprungen), z. B.:

```bash
COTERM_HOST=… COTERM_PORT=… COTERM_USER=… COTERM_PASS=… npx vitest run scripts/accept-zte.test.ts
```

## Dokumentation

- [Benutzerhandbuch](docs/USAGE.md) (Chinesisch)
- [Agent- / MCP-Integration](docs/AGENT_INTEGRATION.md) (Chinesisch)
- [opencode-MCP-Anleitung](docs/OPENCODE_MCP.md) (Chinesisch)
- [Performance und Datengrenzen](docs/PERFORMANCE_HISTORY.md) (Chinesisch)
- [Plugin-Entwicklungsleitfaden](plugins/PLUGIN_GUIDE.md) (Chinesisch)

## Sicherheit

- Der MCP-Server lauscht nur auf einem zufälligen Port auf `127.0.0.1`, authentifiziert mit einem zufälligen Bearer-Token und schreibt seine Discovery-Datei nach `<dataDir>/mcp.json` (Modus `0600`). Token niemals committen oder öffentlich machen.
- Gefährliche Befehle werden durch Richtlinien blockiert und erfordern eine menschliche Freigabe; Agenten können dies nicht umgehen.
- Passwörter werden nur gespeichert, wenn der Benutzer „Passwort merken“ ausdrücklich wählt, und mit Electron `safeStorage` verschlüsselt.
- Hinweise zur Meldung von Sicherheitslücken: [SECURITY.md](SECURITY.md).

## Mitwirken

Issues und Pull Requests sind willkommen. Bitte zuerst [CONTRIBUTING.md](CONTRIBUTING.md) lesen.

## Markenmaterialien

App-Symbole befinden sich in [`assets/icons`](assets/icons), Logo-Lockups, Banner und Social-Preview-Bilder in [`assets/branding`](assets/branding) – siehe [Brand Guide](assets/branding/README.md).

## Lizenz

[MIT](LICENSE) © 2026 Hairui Gao

CoTerm ist ein unabhängiges Open-Source-Projekt und steht in keiner Verbindung zu ZTE, Huawei oder anderen Herstellern und wird von ihnen nicht unterstützt; alle Herstellernamen und Marken gehören ihren jeweiligen Inhabern.

> Diese Übersetzung dient der Bequemlichkeit; maßgeblich ist das [englische README](README.md).
