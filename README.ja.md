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

[简体中文](README.zh-CN.md) | [English](README.md) | **日本語** | [한국어](README.ko.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [Español](README.es.md) | [Русский](README.ru.md)

CoTerm は AI ネイティブなデスクトップ端末です。SSH / Telnet / シリアルコンソール / ローカルシェル / FTP / SFTP に対応し、**MCP（Model Context Protocol）サーバー**を内蔵しているため、人と AI エージェントが同じ端末セッションで協働できます。セッションの記録・再生、レポート出力、構文ハイライトプラグイン、操作意図、軌跡とエンジニアリング活動グラフも備えています。

<p align="center">
  <img src="docs/img/coterm-ai-panel.png" alt="AI 活動パネル付き CoTerm 端末" width="100%">
</p>
<p align="center">
  <img src="docs/img/coterm-terminal.png" alt="CoTerm 端末" width="49%">
  <img src="docs/img/coterm-trajectory.png" alt="CoTerm 軌跡タイムライン" width="49%">
</p>

## 機能

![CoTerm features](assets/branding/features.png)

- **マルチプロトコル接続**：SSH（旧式アルゴリズム、秘密鍵ログイン、ホスト鍵フィンガープリント確認）、Telnet、シリアルコンソール、ローカルシェル。FTP/SFTP ファイル転送。
- **デバイス認識**：ZTE ZXR10 / Huawei VRP / 汎用デバイスのプロンプトを自動判別し、ページングを自動停止。デバイスのエコーと文字コード（UTF-8 / GBK / Big5）にも対応します。
- **端末操作**：タブと分割ペイン、xterm.js レンダリング、行番号とタイムスタンプ、検索、代替画面、再接続、CJK と字形フォールバック。
- **セッション記録・再生**：生バイトストリームと構造化トランスクリプトを保存し、履歴セッションを読み取り専用で再生。PNG / PDF / HTML レポートを出力できます。
- **AI ネイティブ（MCP）**：メインプロセスにローカル MCP サーバーを内蔵（`127.0.0.1` のみ、Bearer トークン）。22 個の `coterm_*` ツールを提供し、セッションの並列起動、最大 200 ウィンドウへの一括コマンド、長時間コマンドの非同期実行、操作意図・Agent 名の表示、人の承認と監査ログに対応します。AI が開いたセッションは CoTerm ウィンドウに同期表示されます。
- **軌跡とエンジニアリング活動グラフ**：タイムライン / グラフ / サマリーの 3 ビューで、セッション・コマンド・ファイル・承認・意図を Git・Dagu・PostgreSQL のデータソースと統合します。
- **プラグインとハイライト**：ネイティブのハイライトプラグイン、Tabby ルールのインポートに対応。プラグインは独立したホストプロセスで分離実行されます。

## リポジトリ構成

| パス | 内容 |
|---|---|
| `packages/core` | Electron 非依存のコア：セッション、デバイスプロファイル、VT/行分割、トランスクリプト、実行器、安全ポリシー、事前チェック |
| `packages/app-main` | Electron メインプロセス：IPC、セッション管理、記録、MCP サーバー、軌跡、活動グラフ、プラグイン管理 |
| `packages/app-renderer` | React レンダラー：端末タブ、サイドバー、検索、AI 活動パネル、グラフ表示 |
| `packages/transport-*` | トランスポート実装：`ssh`、`telnet`、`serial`、`local`、`ftp` |
| `packages/plugin-sdk` / `plugin-host` | プラグインプロトコルと隔離ホスト |
| `packages/record` / `report` | セッション記録、マスキング、再生読み込み、レポート出力 |
| `packages/test-fixtures` | 偽デバイスサーバーと再生用フィクスチャ |
| `plugins/` | 組み込みプラグイン（ハイライトルール）とプラグイン開発ガイド |
| `scripts/` | ビルド、パッケージ、接続検証、MCP プロキシ、クライアント設定スクリプト |
| `e2e/` | Playwright + Electron のエンドツーエンドテスト |

## クイックスタート

必要環境：Node.js ≥ 20、npm。Linux x86_64（Electron 実行には glibc ≥ 2.28、X11）。

```bash
git clone https://github.com/GodDragonStr/CoTerm.git
cd CoTerm
npm install
npm start
```

ワンショットスクリプトを使うこともできます（読み取り専用の `$HOME` などを自動処理）：

```bash
sh scripts/quickstart.sh
```

パッケージ：

```bash
npm run package
# 出力：out/dist/CoTerm-0.1.0-linux-x64.tar.gz
```

## テスト

```bash
npm test            # Vitest：ユニット + 統合
npm run lint        # ESLint
npx playwright test # Electron E2E（X11/DISPLAY とビルド成果物が必要）
```

実機が必要な受け入れテストは環境変数で有効になります（未設定時はスキップ）：

```bash
COTERM_HOST=… COTERM_PORT=… COTERM_USER=… COTERM_PASS=… npx vitest run scripts/accept-zte.test.ts
```

## ドキュメント

- [使用マニュアル](docs/USAGE.md)（中国語）
- [Agent / MCP 連携](docs/AGENT_INTEGRATION.md)（中国語）
- [opencode MCP ガイド](docs/OPENCODE_MCP.md)（中国語）
- [性能とデータ境界](docs/PERFORMANCE_HISTORY.md)（中国語）
- [プラグイン開発ガイド](plugins/PLUGIN_GUIDE.md)（中国語）

## セキュリティ

- MCP サーバーは `127.0.0.1` のランダムポートのみで待ち受け、ランダムな Bearer トークンで認証します。検出ファイルは `<dataDir>/mcp.json`（権限 `0600`）に書き込まれます。トークンをコミットしたり公開したりしないでください。
- 危険なコマンドはポリシーで阻止され、人の承認を待ちます。エージェントは回避できません。
- パスワードはユーザーが「パスワードを記憶する」を明示的に選択した場合のみ保存され、Electron の `safeStorage` で暗号化されます。
- 脆弱性の報告方法は [SECURITY.md](SECURITY.md) を参照してください。

## コントリビューション

Issue と Pull Request を歓迎します。まず [CONTRIBUTING.md](CONTRIBUTING.md) をお読みください。

## ブランド素材

アプリアイコンは [`assets/icons`](assets/icons)、ロゴ・バナー・ソーシャルプレビュー画像は [`assets/branding`](assets/branding) にあります。詳細は[ブランドガイド](assets/branding/README.md)をご覧ください。

## ライセンス

[MIT](LICENSE) © 2026 Hairui Gao

CoTerm は独立したオープンソースプロジェクトであり、ZTE、Huawei その他のベンダーとは提携・推奨関係にありません。記載されているベンダー名および商標は各所有者に帰属します。

> この翻訳は便宜のために提供するものです。正式な基準は[英語 README](README.md)です。
