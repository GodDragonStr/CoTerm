import xtermCss from '@xterm/xterm/css/xterm.css'

/**
 * 全局样式：先注入官方 xterm.css（终端文字层的定位/滚动结构必需），
 * 再追加本应用覆盖规则（更靠后 → 同优先级覆盖生效）。
 *
 * 关键：`.xterm-viewport{position:absolute;inset:0}` 缺了它，历史缓冲区一增高
 * 视口就会把 `.xterm-screen` 往下顶、终端内容整体滚出可视区（"回显偏移消失"）。
 */
const CSS = `
${xtermCss}

/* === CoTerm 覆盖层 === */
:root {
  color-scheme: dark;
  --ct-bg: #0f1115;
  --ct-panel: #151920;
  --ct-panel-alt: #1b2028;
  --ct-border: #262c35;
  --ct-text: #e4e9f0;
  --ct-accent: #4c8de6;
  --ct-danger: #e05c63;
  --ct-success: #3fa776;
  --ct-warn: #d7a24a;
}

* { box-sizing: border-box; }

html, body, #root {
  height: 100%;
  max-height: 100%;
  overflow: hidden;
  margin: 0;
  background: var(--ct-bg);
  color: var(--ct-text);
  font-family: "Noto Sans CJK SC", "Source Han Sans SC", system-ui, -apple-system, "Segoe UI", sans-serif;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}

::selection { background: rgba(76, 141, 230, 0.30); }

/* 细滚动条，悬停加亮——默认样式在深色界面里非常突兀 */
::-webkit-scrollbar { width: 10px; height: 10px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb {
  background: #2a3542;
  border-radius: 6px;
  border: 2px solid transparent;
  background-clip: content-box;
}
::-webkit-scrollbar-thumb:hover { background: #3b4a5c; background-clip: content-box; }

/* 键盘可见焦点（鼠标点击不显示），这是可访问性与"精致感"的分水岭 */
:focus-visible {
  outline: 2px solid var(--ct-accent);
  outline-offset: 2px;
  border-radius: 4px;
}

button { transition: background 120ms ease, border-color 120ms ease, color 120ms ease, transform 80ms ease; }
button:active:not(:disabled) { transform: translateY(1px); }
button:disabled { opacity: 0.55; cursor: not-allowed; }

input, select {
  transition: border-color 120ms ease, box-shadow 120ms ease;
}
input:focus, select:focus {
  border-color: var(--ct-accent) !important;
  box-shadow: 0 0 0 3px rgba(76, 141, 230, 0.16);
  outline: none;
}

@keyframes coterm-dialog-in {
  from { opacity: 0; transform: translateY(6px) scale(0.985); }
  to { opacity: 1; transform: none; }
}

/* xterm 必须填满宿主，否则会按上次的行数撑高，把整页顶出去 */
.xterm { height: 100%; padding: 6px 0 0 2px; }
.xterm-viewport { overflow-y: auto !important; background-color: transparent !important; }
/* 隐藏 xterm 原生滚动条：滚动由应用自绘滚动条 + wheel/快捷键驱动（见 XtermTerminal.tsx） */
.xterm-viewport::-webkit-scrollbar { width: 0; height: 0; }
`

export function installGlobalStyles(): void {
  if (typeof document === 'undefined') return
  if (document.getElementById('coterm-global-styles') !== null) return
  const style = document.createElement('style')
  style.id = 'coterm-global-styles'
  style.textContent = CSS
  document.head.appendChild(style)
}
