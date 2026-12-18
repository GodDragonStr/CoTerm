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
  --ct-bg: #0a0d12;
  --ct-panel: #0f141b;
  --ct-panel-alt: #161f2b;
  --ct-panel-hover: #1b2634;
  --ct-border: #1f2a38;
  --ct-border-strong: #2d3c4f;
  --ct-text: #e8eef6;
  --ct-text-dim: #98a7ba;
  --ct-text-faint: #68778a;
  --ct-accent: #4d9fff;
  --ct-accent-soft: rgba(77, 159, 255, 0.14);
  --ct-danger: #f07178;
  --ct-success: #45c49a;
  --ct-warn: #e5ad55;
}

* { box-sizing: border-box; }

html, body, #root {
  height: 100%;
  max-height: 100%;
  overflow: hidden;
  margin: 0;
  background: var(--ct-bg);
  color: var(--ct-text);
  font-family: "Noto Sans CJK SC", "Source Han Sans", system-ui, -apple-system, "Segoe UI", sans-serif;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}

::selection { background: rgba(77, 159, 255, 0.32); }

/* 细滚动条，悬停加亮——默认样式在深色界面里非常突兀 */
::-webkit-scrollbar { width: 9px; height: 9px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb {
  background: #273545;
  border-radius: 6px;
  border: 2px solid transparent;
  background-clip: content-box;
}
::-webkit-scrollbar-thumb:hover { background: #3a4b60; background-clip: content-box; }

/* 键盘可见焦点（鼠标点击不显示），这是可访问性与"精致感"的分水岭 */
:focus-visible {
  outline: 2px solid var(--ct-accent);
  outline-offset: 2px;
  border-radius: 5px;
}

button, input, select, textarea { font-family: inherit; }
button { transition: background 120ms ease, border-color 120ms ease, color 120ms ease, filter 120ms ease, transform 80ms ease; }
button:hover:not(:disabled) { filter: brightness(1.1); }
button:active:not(:disabled) { transform: translateY(1px); }
button:disabled { opacity: 0.5; cursor: not-allowed; }

input, select, textarea {
  transition: border-color 120ms ease, box-shadow 120ms ease, background 120ms ease;
}
input:hover, select:hover, textarea:hover { border-color: var(--ct-border-strong); }
input::placeholder, textarea::placeholder { color: var(--ct-text-faint); }
select option { background: var(--ct-panel); color: var(--ct-text); }
input:focus, select:focus, textarea:focus {
  border-color: var(--ct-accent) !important;
  box-shadow: 0 0 0 3px rgba(77, 159, 255, 0.16);
  outline: none;
}

.ct-session-item { transition: background 120ms ease, border-color 120ms ease; }
.ct-session-item:hover { background: rgba(255, 255, 255, 0.045) !important; }
.ct-session-actions { display: flex; align-items: center; gap: 2px; flex: 0 0 auto; }
.ct-row-action { opacity: 0.72; }
.ct-row-action:hover { opacity: 1; background: rgba(255, 255, 255, 0.08) !important; color: var(--ct-text) !important; }
.ct-session-item.is-compact .ct-session-actions { display: none; }
.ct-session-item.is-compact:hover .ct-session-actions {
  display: flex;
  position: absolute;
  right: 4px;
  top: 50%;
  transform: translateY(-50%);
  padding: 2px;
  border-radius: 6px;
  background: var(--ct-panel);
  border: 1px solid var(--ct-border-strong);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
  z-index: 2;
}
.ct-history-item { transition: background 120ms ease; }
.ct-history-item:hover { background: rgba(255, 255, 255, 0.04) !important; }
.ct-resizer { background: transparent; transition: background 120ms ease; }
.ct-resizer:hover { background: rgba(77, 159, 255, 0.45) !important; }
.ct-tab { transition: background 120ms ease, color 120ms ease, border-color 120ms ease; }
.ct-tab:hover { background: rgba(255, 255, 255, 0.04); color: var(--ct-text) !important; }
.ct-tab.is-active { box-shadow: inset 0 -4px 12px rgba(77, 159, 255, 0.08); }
.ct-tab-close:hover { background: rgba(240, 113, 120, 0.18); color: var(--ct-danger) !important; }
.ct-tab-action:hover { background: rgba(255, 255, 255, 0.06); color: var(--ct-text) !important; }
.ct-status-btn {
  padding: 3px 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--ct-text-dim);
  font-size: 11px;
  line-height: 1.4;
  cursor: pointer;
  white-space: nowrap;
}
.ct-status-btn:hover { background: rgba(255, 255, 255, 0.06); color: var(--ct-text); }
.ct-status-btn.is-active { color: var(--ct-accent); background: rgba(77, 159, 255, 0.12); border-color: rgba(77, 159, 255, 0.3); }
.ct-status-btn.is-warn { color: var(--ct-warn); background: rgba(229, 173, 85, 0.12); border-color: rgba(229, 173, 85, 0.35); }
.ct-traj-row { transition: background 120ms ease; }
.ct-traj-row:hover { background: rgba(255, 255, 255, 0.04); }
.ct-menu-item { transition: background 120ms ease, color 120ms ease; }
.ct-menu-item:hover:not(:disabled) { background: rgba(255, 255, 255, 0.06); }

/* 会话编辑表单：统一控件节奏与层次，避免控件散落和过重的说明文案 */
.ct-form-section { display: flex; flex-direction: column; gap: 10px; padding: 14px 0; }
.ct-form-section + .ct-form-section { border-top: 1px solid var(--ct-border); }
.ct-form-section:first-child { padding-top: 4px; }
.ct-form-section-title { font-size: 11px; font-weight: 600; color: var(--ct-text-dim); letter-spacing: 0.02em; }
.ct-form-grid { display: grid; gap: 11px 12px; align-items: start; }
.ct-field { min-width: 0; display: flex; flex-direction: column; }
.ct-field-label-row { display: flex; align-items: center; gap: 3px; margin-bottom: 5px; min-height: 16px; }
.ct-field-label { font-size: 11.5px; font-weight: 500; color: var(--ct-text-dim); line-height: 16px; }
.ct-field-req { color: var(--ct-danger); font-size: 11px; line-height: 1; }
.ct-form-input, .ct-form-select {
  width: 100%;
  box-sizing: border-box;
  height: 34px;
  padding: 0 10px;
  background: #0b1017;
  color: var(--ct-text);
  border: 1px solid var(--ct-border);
  border-radius: 6px;
  font-size: 12.5px;
  outline: none;
}
.ct-form-select { padding-right: 8px; }
.ct-form-input::placeholder { color: var(--ct-text-faint); }
.ct-field-error { margin-top: 4px; font-size: 11px; line-height: 1.45; color: var(--ct-danger); }
.ct-field-hint { margin-top: 4px; font-size: 11px; line-height: 1.45; color: var(--ct-text-faint); }
.ct-form-tools { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ct-form-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 28px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid var(--ct-border-strong);
  background: transparent;
  color: var(--ct-text-dim);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
}
.ct-form-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.055); color: var(--ct-text); border-color: #3a4c62; }
.ct-form-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.ct-form-btn.ct-form-btn-primary {
  height: 32px;
  padding: 0 14px;
  border-color: var(--ct-accent);
  background: var(--ct-accent);
  color: #fff;
  font-size: 12px;
  font-weight: 600;
}
.ct-form-btn.ct-form-btn-primary:hover:not(:disabled) { background: #3f8ff2; border-color: #3f8ff2; color: #fff; }
.ct-form-btn.ct-form-btn-save { height: 32px; padding: 0 13px; color: var(--ct-text); background: var(--ct-panel-alt); }
.ct-form-btn.ct-form-btn-ghost { height: 32px; border-color: transparent; padding: 0 11px; }
.ct-password-row { display: flex; gap: 6px; align-items: center; }
.ct-password-row .ct-form-input { flex: 1; min-width: 0; }
.ct-password-row .ct-form-btn { height: 34px; flex: 0 0 auto; }
.ct-form-panel { display: flex; flex-direction: column; gap: 9px; padding: 10px 11px; border: 1px solid var(--ct-border); border-radius: 7px; background: rgba(255, 255, 255, 0.016); }
.ct-form-check { display: flex; align-items: flex-start; gap: 9px; font-size: 12px; color: var(--ct-text-dim); line-height: 1.45; cursor: pointer; user-select: none; }
.ct-form-check input[type='checkbox'] {
  appearance: none;
  flex: 0 0 auto;
  width: 15px;
  height: 15px;
  margin: 1px 0 0;
  border: 1px solid var(--ct-border-strong);
  border-radius: 4px;
  background: #0b1017;
  cursor: pointer;
  position: relative;
}
.ct-form-check input[type='checkbox']:hover { border-color: #465a73; }
.ct-form-check input[type='checkbox']:checked { background: var(--ct-accent); border-color: var(--ct-accent); }
.ct-form-check input[type='checkbox']:checked::after {
  content: '';
  position: absolute;
  left: 4px;
  top: 1px;
  width: 5px;
  height: 8px;
  border-right: 2px solid #fff;
  border-bottom: 2px solid #fff;
  transform: rotate(40deg);
}
.ct-form-check strong { display: block; color: var(--ct-text); font-size: 12px; font-weight: 500; }
.ct-form-check-desc { display: block; margin-top: 2px; font-size: 11px; line-height: 1.45; color: var(--ct-text-faint); }
.ct-form-callout { padding: 8px 10px; border: 1px solid var(--ct-border); border-radius: 7px; font-size: 11.5px; line-height: 1.55; color: var(--ct-text-dim); background: rgba(255, 255, 255, 0.018); }
.ct-form-callout.is-warn { border-color: rgba(229, 173, 85, 0.28); color: var(--ct-warn); background: rgba(229, 173, 85, 0.06); }
.ct-form-callout.is-danger { border-color: rgba(240, 113, 120, 0.28); color: var(--ct-danger); background: rgba(240, 113, 120, 0.06); }
.ct-form-callout.is-ok { border-color: rgba(69, 196, 154, 0.28); color: var(--ct-success); background: rgba(69, 196, 154, 0.06); }
.ct-form-chip { display: inline-flex; align-items: center; padding: 3px 7px; border-radius: 5px; font-size: 11px; line-height: 1.3; }
.ct-form-chip.is-ok { color: var(--ct-success); background: rgba(69, 196, 154, 0.10); }
.ct-form-chip.is-fail { color: var(--ct-danger); background: rgba(240, 113, 120, 0.10); }
.ct-form-inline { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.ct-form-advanced-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  align-self: flex-start;
  padding: 12px 0 6px;
  border: none;
  background: transparent;
  color: var(--ct-text-dim);
  font-size: 12px;
  cursor: pointer;
}
.ct-form-advanced-toggle:hover { color: var(--ct-text); }
.ct-form-advanced-caret { display: inline-block; width: 12px; font-size: 10px; color: var(--ct-text-faint); }
.ct-form-advanced { margin-top: 2px; padding: 11px 12px; border: 1px solid var(--ct-border); border-radius: 7px; background: rgba(255, 255, 255, 0.016); }
.ct-form-footer {
  position: sticky;
  bottom: -18px;
  z-index: 2;
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 8px;
  padding: 13px 22px;
  margin: 4px -22px -18px;
  background: var(--ct-panel);
  border-top: 1px solid var(--ct-border);
}
.ct-form-footer .ct-form-btn { margin: 0 !important; }
.ct-dialog-close:hover { background: rgba(255, 255, 255, 0.07) !important; color: var(--ct-text) !important; }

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
