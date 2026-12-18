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

[简体中文](README.zh-CN.md) | [English](README.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [Español](README.es.md) | **Русский**

CoTerm — это AI-нативный настольный терминал. Он поддерживает SSH / Telnet / последовательную консоль / локальную оболочку / FTP / SFTP и содержит встроенный **сервер MCP (Model Context Protocol)**, позволяя людям и AI-агентам работать в одной терминальной сессии. Также доступны запись и воспроизведение сессий, экспорт отчётов, плагины подсветки синтаксиса, намерения операций и траектория / граф инженерной активности.

<p align="center">
  <img src="docs/img/coterm-ai-panel.png" alt="Терминал CoTerm с панелью активности AI" width="100%">
</p>
<p align="center">
  <img src="docs/img/coterm-terminal.png" alt="Терминал CoTerm" width="49%">
  <img src="docs/img/coterm-trajectory.png" alt="Хронология траектории CoTerm" width="49%">
</p>

## Возможности

![CoTerm features](assets/branding/features.png)

- **Мультипротокольное подключение**: SSH (устаревшие алгоритмы, вход по закрытому ключу, проверка отпечатка хоста), Telnet, последовательная консоль, локальная оболочка; передача файлов FTP/SFTP.
- **Распознавание устройств**: автоматически определяет приглашения ZTE ZXR10 / Huawei VRP / универсальных устройств, отключает постраничный вывод, обрабатывает эхо устройства и кодировки (UTF-8 / GBK / Big5).
- **Работа в терминале**: вкладки и разделённые панели, рендеринг xterm.js, номера строк и метки времени, поиск, альтернативный экран, переподключение, поддержка CJK и замена отсутствующих глифов.
- **Запись и воспроизведение сессий**: необработанный байтовый поток + структурированная расшифровка на диске, воспроизведение прошлых сессий только для чтения, экспорт в отчёты PNG / PDF / HTML.
- **AI-нативность (MCP)**: встроенный локальный MCP-сервер в главном процессе (только `127.0.0.1`, Bearer-токен) с 22 инструментами `coterm_*` — параллельное открытие сессий, пакетные команды до 200 окон, асинхронные длительные команды, метки намерений и имён агентов, подтверждение человеком и полный аудит; сессии, открытые AI, отображаются в окне CoTerm в реальном времени.
- **Траектория и граф активности**: режимы хронологии, графа и сводки по сессиям, командам, файлам, подтверждениям и намерениям, объединённые с источниками Git, Dagu и PostgreSQL.
- **Плагины и подсветка**: встроенный плагин подсветки с импортом правил Tabby; плагины выполняются изолированно в отдельном хост-процессе.

## Структура репозитория

| Путь | Описание |
|---|---|
| `packages/core` | Ядро без зависимости от Electron: сессии, профили устройств, разбиение VT/строк, расшифровка, исполнитель, политики безопасности, предварительные проверки |
| `packages/app-main` | Главный процесс Electron: IPC, управление сессиями, запись, MCP-сервер, траектория, граф активности, управление плагинами |
| `packages/app-renderer` | Рендерер React: вкладки терминала, боковая панель, поиск, панель активности AI, представления графов |
| `packages/transport-*` | Реализации транспорта: `ssh`, `telnet`, `serial`, `local`, `ftp` |
| `packages/plugin-sdk` / `plugin-host` | Протокол плагинов и изолированный хост |
| `packages/record` / `report` | Запись сессий, маскирование, чтение воспроизведения, экспорт отчётов |
| `packages/test-fixtures` | Серверы фиктивных устройств и данные для воспроизведения |
| `plugins/` | Встроенные плагины (правила подсветки) и руководство по разработке плагинов |
| `scripts/` | Скрипты сборки, упаковки, проверки соединения, MCP-прокси и настройки клиентов |
| `e2e/` | Сквозные тесты Playwright + Electron |

## Быстрый старт

Требования: Node.js ≥ 20, npm; Linux x86_64 (glibc ≥ 2.28, X11 для запуска Electron).

```bash
git clone https://github.com/GodDragonStr/CoTerm.git
cd CoTerm
npm install
npm start
```

Также можно использовать скрипт запуска одной командой (автоматически обрабатывает `$HOME` только для чтения и другие ограниченные среды):

```bash
sh scripts/quickstart.sh
```

Сборка пакета:

```bash
npm run package
# результат: out/dist/CoTerm-0.1.0-linux-x64.tar.gz
```

## Тестирование

```bash
npm test            # Vitest: модульные + интеграционные
npm run lint        # ESLint
npx playwright test # E2E Electron (нужны X11/DISPLAY и собранный проект)
```

Приёмочные тесты с реальными устройствами включаются переменными окружения (без них пропускаются), например:

```bash
COTERM_HOST=… COTERM_PORT=… COTERM_USER=… COTERM_PASS=… npx vitest run scripts/accept-zte.test.ts
```

## Документация

- [Руководство пользователя](docs/USAGE.md) (на китайском)
- [Интеграция Agent / MCP](docs/AGENT_INTEGRATION.md) (на китайском)
- [Руководство по MCP для opencode](docs/OPENCODE_MCP.md) (на китайском)
- [Производительность и границы данных](docs/PERFORMANCE_HISTORY.md) (на китайском)
- [Руководство по разработке плагинов](plugins/PLUGIN_GUIDE.md) (на китайском)

## Безопасность

- MCP-сервер слушает только случайный порт на `127.0.0.1`, использует случайный Bearer-токен и записывает файл обнаружения в `<dataDir>/mcp.json` (права `0600`). Не коммитьте токен и не публикуйте его.
- Опасные команды блокируются политикой и требуют подтверждения человека; агенты не могут это обойти.
- Пароли сохраняются только при явном выборе «запомнить пароль» и шифруются через Electron `safeStorage`.
- Как сообщить об уязвимости — см. [SECURITY.md](SECURITY.md).

## Участие в проекте

Issues и Pull Requests приветствуются. Пожалуйста, сначала прочитайте [CONTRIBUTING.md](CONTRIBUTING.md).

## Бренд-материалы

Иконки приложения находятся в [`assets/icons`](assets/icons), логотипы, баннеры и изображения для соцсетей — в [`assets/branding`](assets/branding); подробнее в [руководстве по бренду](assets/branding/README.md).

## Лицензия

[MIT](LICENSE) © 2026 Hairui Gao

CoTerm — независимый открытый проект; он не связан с ZTE, Huawei или другими производителями и не поддерживается ими. Названия и товарные знаки принадлежат их владельцам.

> Перевод предоставлен для удобства; основным является [README на английском](README.md).
