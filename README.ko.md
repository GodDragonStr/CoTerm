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

[简体中文](README.zh-CN.md) | [English](README.md) | [日本語](README.ja.md) | **한국어** | [Deutsch](README.de.md) | [Français](README.fr.md) | [Español](README.es.md) | [Русский](README.ru.md)

CoTerm은 AI 네이티브 데스크톱 터미널입니다. SSH / Telnet / 시리얼 콘솔 / 로컬 셸 / FTP / SFTP를 지원하며 **MCP(Model Context Protocol) 서버**를 내장해 사람과 AI 에이전트가 같은 터미널 세션에서 협업할 수 있습니다. 세션 기록 및 재생, 보고서 내보내기, 구문 강조 플러그인, 작업 의도, 궤적 및 엔지니어링 활동 그래프도 제공합니다.

<p align="center">
  <img src="docs/img/coterm-ai-panel.png" alt="AI 활동 패널이 있는 CoTerm 터미널" width="100%">
</p>
<p align="center">
  <img src="docs/img/coterm-terminal.png" alt="CoTerm 터미널" width="49%">
  <img src="docs/img/coterm-trajectory.png" alt="CoTerm 궤적 타임라인" width="49%">
</p>

## 기능

![CoTerm features](assets/branding/features.png)

- **다중 프로토콜 연결**: SSH(구형 알고리즘, 개인 키 로그인, 호스트 지문 확인), Telnet, 시리얼 콘솔, 로컬 셸, FTP/SFTP 파일 전송.
- **장비 인식**: ZTE ZXR10 / Huawei VRP / 범용 장비 프롬프트를 자동으로 인식하고 페이징을 끄며, 장비 에코와 문자셋(UTF-8 / GBK / Big5)을 처리합니다.
- **터미널 경험**: 탭과 분할 창, xterm.js 렌더링, 줄 번호와 타임스탬프, 검색, 대체 화면, 재연결, CJK 및 글리프 대체.
- **세션 기록 및 재생**: 원시 바이트 스트림 + 구조화된 트랜스크립트를 저장하고 과거 세션을 읽기 전용으로 재생하며 PNG / PDF / HTML 보고서로 내보냅니다.
- **AI 네이티브(MCP)**: 메인 프로세스에 내장 MCP 서버(`127.0.0.1`만, Bearer 토큰)로 22개의 `coterm_*` 도구를 제공합니다 — 세션 병렬 열기, 최대 200개 창 대상 일괄 명령, 장시간 명령 비동기 실행, 작업 의도·Agent 이름 표시, 사람 승인과 전체 감사 로그. AI가 연 세션은 CoTerm 창에 실시간으로 표시됩니다.
- **궤적 및 엔지니어링 활동 그래프**: 타임라인 / 그래프 / 요약 3개 보기로 세션·명령·파일·승인·의도를 Git·Dagu·PostgreSQL 데이터 소스와 통합합니다.
- **플러그인 및 강조**: 기본 강조 플러그인, Tabby 규칙 가져오기 지원. 플러그인은 별도 호스트 프로세스에서 격리 실행됩니다.

## 저장소 구조

| 경로 | 설명 |
|---|---|
| `packages/core` | Electron 독립 코어: 세션, 장비 프로필, VT/줄 분할, 트랜스크립트, 실행기, 안전 정책, 사전 검사 |
| `packages/app-main` | Electron 메인 프로세스: IPC, 세션 관리, 기록, MCP 서버, 궤적, 활동 그래프, 플러그인 관리 |
| `packages/app-renderer` | React 렌더러: 터미널 탭, 사이드바, 검색, AI 활동 패널, 그래프 보기 |
| `packages/transport-*` | 전송 구현: `ssh`, `telnet`, `serial`, `local`, `ftp` |
| `packages/plugin-sdk` / `plugin-host` | 플러그인 프로토콜 및 격리 호스트 |
| `packages/record` / `report` | 세션 기록, 마스킹, 재생 읽기, 보고서 내보내기 |
| `packages/test-fixtures` | 가짜 장비 서버와 재생 픽스처 |
| `plugins/` | 내장 플러그인(강조 규칙)과 플러그인 개발 가이드 |
| `scripts/` | 빌드, 패키징, 연결 검증, MCP 프록시, 클라이언트 설정 스크립트 |
| `e2e/` | Playwright + Electron 엔드투엔드 테스트 |

## 빠른 시작

요구 사항: Node.js ≥ 20, npm, Linux x86_64(Electron 실행용 glibc ≥ 2.28, X11).

```bash
git clone https://github.com/GodDragonStr/CoTerm.git
cd CoTerm
npm install
npm start
```

읽기 전용 `$HOME` 같은 제한 환경을 자동 처리하는 원샷 스크립트도 사용할 수 있습니다:

```bash
sh scripts/quickstart.sh
```

패키징:

```bash
npm run package
# 결과물: out/dist/CoTerm-0.1.0-linux-x64.tar.gz
```

## 테스트

```bash
npm test            # Vitest: 단위 + 통합
npm run lint        # ESLint
npx playwright test # Electron E2E (X11/DISPLAY와 빌드 결과물 필요)
```

실제 장비가 필요한 인수 테스트는 환경 변수로 활성화됩니다(미설정 시 건너뜀):

```bash
COTERM_HOST=… COTERM_PORT=… COTERM_USER=… COTERM_PASS=… npx vitest run scripts/accept-zte.test.ts
```

## 문서

- [사용 설명서](docs/USAGE.md) (중국어)
- [Agent / MCP 통합](docs/AGENT_INTEGRATION.md) (중국어)
- [opencode MCP 가이드](docs/OPENCODE_MCP.md) (중국어)
- [성능 및 데이터 경계](docs/PERFORMANCE_HISTORY.md) (중국어)
- [플러그인 개발 가이드](plugins/PLUGIN_GUIDE.md) (중국어)

## 보안

- MCP 서버는 `127.0.0.1`의 임의 포트에서만 수신하며 무작위 Bearer 토큰으로 인증하고, 검색 파일을 `<dataDir>/mcp.json`(권한 `0600`)에 기록합니다. 토큰을 커밋하거나 공개하지 마세요.
- 위험 명령은 정책으로 차단되고 사람의 승인을 기다립니다. 에이전트는 우회할 수 없습니다.
- 비밀번호는 사용자가 "비밀번호 기억"을 명시적으로 선택한 경우에만 저장되며 Electron `safeStorage`로 암호화됩니다.
- 취약점 보고 방법은 [SECURITY.md](SECURITY.md)를 참고하세요.

## 기여

이슈와 Pull Request를 환영합니다. 먼저 [CONTRIBUTING.md](CONTRIBUTING.md)를 읽어 주세요.

## 브랜드 에셋

앱 아이콘은 [`assets/icons`](assets/icons)에, 로고·배너·소셜 프리뷰 이미지는 [`assets/branding`](assets/branding)에 있습니다. 자세한 내용은 [브랜드 가이드](assets/branding/README.md)를 참고하세요.

## 라이선스

[MIT](LICENSE) © 2026 Hairui Gao

CoTerm은 독립 오픈 소스 프로젝트로 ZTE, Huawei 등 어떤 벤더와도 제휴하거나 보증받지 않습니다. 언급된 벤더 이름과 상표는 각 소유자의 자산입니다.

> 이 번역은 편의를 위해 제공됩니다. 기준 문서는 [영어 README](README.md)입니다.
