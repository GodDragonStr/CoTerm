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

[简体中文](README.zh-CN.md) | [English](README.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | **Español** | [Русский](README.ru.md)

CoTerm es un terminal de escritorio nativo para IA. Admite SSH / Telnet / consola serie / shell local / FTP / SFTP e incluye un **servidor MCP (Model Context Protocol)** integrado, para que personas y agentes de IA trabajen en la misma sesión de terminal. También ofrece grabación y reproducción de sesiones, exportación de informes, plugins de resaltado de sintaxis, intenciones de operación y una vista de trayectoria / grafo de actividad.

<p align="center">
  <img src="docs/img/coterm-ai-panel.png" alt="Terminal CoTerm con panel de actividad de IA" width="100%">
</p>
<p align="center">
  <img src="docs/img/coterm-terminal.png" alt="Terminal CoTerm" width="49%">
  <img src="docs/img/coterm-trajectory.png" alt="Cronología de trayectoria CoTerm" width="49%">
</p>

## Funciones

![CoTerm features](assets/branding/features.png)

- **Conectividad multiprotocolo**: SSH (algoritmos antiguos, inicio con clave privada, verificación de huella del host), Telnet, consola serie, shell local; transferencia de archivos FTP/SFTP.
- **Detección de dispositivos**: reconoce automáticamente los prompts de ZTE ZXR10 / Huawei VRP / genéricos, desactiva la paginación y gestiona el eco y los juegos de caracteres (UTF-8 / GBK / Big5).
- **Experiencia de terminal**: pestañas y paneles divididos, renderizado con xterm.js, números de línea y marcas de tiempo, búsqueda, pantalla alternativa, reconexión, compatibilidad CJK y sustitución de glifos ausentes.
- **Grabación y reproducción**: flujo de bytes sin procesar + transcripción estructurada en disco, reproducción de solo lectura de sesiones pasadas, exportación a informes PNG / PDF / HTML.
- **Nativo para IA (MCP)**: servidor MCP local integrado en el proceso principal (solo `127.0.0.1`, token Bearer) con 22 herramientas `coterm_*` — apertura paralela de sesiones, comandos por lotes en hasta 200 ventanas, tareas asíncronas, etiquetas de intención y de agente, aprobación humana y pista de auditoría completa; las sesiones abiertas por una IA aparecen en directo en la ventana de CoTerm.
- **Trayectoria y grafo de actividad**: vistas de cronología, grafo y resumen de sesiones, comandos, archivos, aprobaciones e intenciones, unificadas con fuentes Git, Dagu y PostgreSQL.
- **Plugins y resaltado**: plugin de resaltado nativo con importación de reglas de Tabby; los plugins se ejecutan aislados en un proceso host independiente.

## Estructura del repositorio

| Ruta | Descripción |
|---|---|
| `packages/core` | Núcleo independiente de Electron: sesiones, perfiles de dispositivo, división VT/líneas, transcripción, ejecutor, políticas de seguridad, comprobaciones previas |
| `packages/app-main` | Proceso principal de Electron: IPC, gestión de sesiones, grabación, servidor MCP, trayectoria, grafo de actividad, gestión de plugins |
| `packages/app-renderer` | Renderizador React: pestañas de terminal, barra lateral, búsqueda, panel de actividad de IA, vistas de grafo |
| `packages/transport-*` | Implementaciones de transporte: `ssh`, `telnet`, `serial`, `local`, `ftp` |
| `packages/plugin-sdk` / `plugin-host` | Protocolo de plugins y host aislado |
| `packages/record` / `report` | Grabación de sesiones, enmascarado, lectura de reproducción, exportación de informes |
| `packages/test-fixtures` | Servidores de dispositivos simulados y datos de reproducción |
| `plugins/` | Plugins integrados (reglas de resaltado) y guía de desarrollo de plugins |
| `scripts/` | Scripts de compilación, empaquetado, pruebas de conectividad, proxy MCP y configuración de cliente |
| `e2e/` | Pruebas de extremo a extremo con Playwright + Electron |

## Inicio rápido

Requisitos: Node.js ≥ 20, npm; Linux x86_64 (glibc ≥ 2.28, X11 para ejecutar Electron).

```bash
git clone https://github.com/GodDragonStr/CoTerm.git
cd CoTerm
npm install
npm start
```

También puede usar el script todo-en-uno (gestiona automáticamente un `$HOME` de solo lectura y entornos restringidos):

```bash
sh scripts/quickstart.sh
```

Empaquetado:

```bash
npm run package
# salida: out/dist/CoTerm-0.1.0-linux-x64.tar.gz
```

## Pruebas

```bash
npm test            # Vitest: unidad + integración
npm run lint        # ESLint
npx playwright test # E2E de Electron (requiere X11/DISPLAY y una compilación)
```

Las pruebas de aceptación con dispositivos reales se activan mediante variables de entorno (se omiten si no están definidas), por ejemplo:

```bash
COTERM_HOST=… COTERM_PORT=… COTERM_USER=… COTERM_PASS=… npx vitest run scripts/accept-zte.test.ts
```

## Documentación

- [Manual de usuario](docs/USAGE.md) (chino)
- [Integración de Agent / MCP](docs/AGENT_INTEGRATION.md) (chino)
- [Guía de MCP para opencode](docs/OPENCODE_MCP.md) (chino)
- [Rendimiento y límites de datos](docs/PERFORMANCE_HISTORY.md) (chino)
- [Guía de desarrollo de plugins](plugins/PLUGIN_GUIDE.md) (chino)

## Seguridad

- El servidor MCP solo escucha en un puerto aleatorio de `127.0.0.1`, se autentica con un token Bearer aleatorio y escribe su archivo de descubrimiento en `<dataDir>/mcp.json` (permisos `0600`). No confirme el token en el repositorio ni lo exponga públicamente.
- Los comandos peligrosos se bloquean por política y requieren aprobación humana; los agentes no pueden eludirlo.
- Las contraseñas solo se guardan cuando el usuario elige explícitamente «recordar contraseña», cifradas con Electron `safeStorage`.
- Consulte [SECURITY.md](SECURITY.md) para informar de vulnerabilidades.

## Contribuir

Se aceptan Issues y Pull Requests. Lea primero [CONTRIBUTING.md](CONTRIBUTING.md).

## Recursos de marca

Los iconos de la aplicación están en [`assets/icons`](assets/icons), y los logotipos, banners e imágenes de vista previa social en [`assets/branding`](assets/branding); consulta la [guía de marca](assets/branding/README.md).

## Licencia

[MIT](LICENSE) © 2026 Hairui Gao

CoTerm es un proyecto de código abierto independiente y no está afiliado ni respaldado por ZTE, Huawei ni ningún otro fabricante; los nombres y marcas mencionados pertenecen a sus respectivos propietarios.

> Esta traducción se ofrece por comodidad; el [README en inglés](README.md) es la referencia principal.
