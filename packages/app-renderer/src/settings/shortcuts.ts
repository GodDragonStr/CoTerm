export type ShortcutId = 'tabPrev' | 'tabNext' | 'splitV' | 'splitH' | 'closePane' | 'copy' | 'paste' | 'find' | 'clear' | 'zen'

export interface ShortcutDef {
  id: ShortcutId
  label: string
  defaultCombo: string
}

export const SHORTCUT_DEFS: ShortcutDef[] = [
  { id: 'tabPrev', label: '上一个标签', defaultCombo: 'Alt+[' },
  { id: 'tabNext', label: '下一个标签', defaultCombo: 'Alt+]' },
  { id: 'splitV', label: '上下分屏', defaultCombo: 'Ctrl+Shift+D' },
  { id: 'splitH', label: '左右分屏', defaultCombo: 'Ctrl+Shift+E' },
  { id: 'closePane', label: '关闭当前窗格', defaultCombo: 'Ctrl+Shift+W' },
  { id: 'copy', label: '复制（终端）', defaultCombo: 'Ctrl+Shift+C' },
  { id: 'paste', label: '粘贴（终端）', defaultCombo: 'Ctrl+Shift+V' },
  { id: 'find', label: '查找', defaultCombo: 'Ctrl+F' },
  { id: 'clear', label: '窗口清屏', defaultCombo: 'Ctrl+Shift+K' },
  { id: 'zen', label: '纯净窗口模式', defaultCombo: 'Ctrl+Shift+Z' },
]

const STORAGE_KEY = 'coterm.shortcuts.v1'

function defaults(): Record<ShortcutId, string> {
  const out = {} as Record<ShortcutId, string>
  for (const d of SHORTCUT_DEFS) out[d.id] = d.defaultCombo
  return out
}

function load(): Record<ShortcutId, string> {
  const out = defaults()
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw !== null) {
      const parsed = JSON.parse(raw) as Partial<Record<ShortcutId, string>>
      for (const d of SHORTCUT_DEFS) {
        const v = parsed[d.id]
        if (typeof v === 'string' && v !== '') out[d.id] = v
      }
    }
  } catch {
    // 配置损坏用默认值
  }
  return out
}

let current: Record<ShortcutId, string> = load()
const listeners = new Set<() => void>()

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current))
  } catch {
    // ignore
  }
  for (const cb of listeners) cb()
  // 同步到主进程应用菜单（有效的 Electron accelerator 会更新/禁用对应菜单项）
  void window.coterm?.setShortcuts?.(getShortcuts())
}

export function getShortcuts(): Record<ShortcutId, string> {
  return { ...current }
}

export function setShortcut(id: ShortcutId, combo: string): void {
  current = { ...current, [id]: combo }
  persist()
}

export function resetShortcuts(): void {
  current = defaults()
  persist()
}

export function subscribeShortcuts(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

/** 把键盘事件归一化为组合键字符串（Ctrl+Alt+Shift+Key，顺序固定）。 */
export function comboFromEvent(e: Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey' | 'key'>): string {
  const mods: string[] = []
  if (e.ctrlKey || e.metaKey) mods.push('Ctrl')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')
  let key = e.key
  if (key === ' ') key = 'Space'
  else if (/^[a-z]$/i.test(key)) key = key.toUpperCase()
  else if (key.length === 1) {
    // 标点保留原样（[ ] 等）
  } else if (!/^F\d{1,2}$/i.test(key)) {
    key = key.charAt(0).toUpperCase() + key.slice(1)
  }
  return mods.length > 0 ? `${mods.join('+')}+${key}` : key
}

export function eventMatches(e: Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey' | 'key'>, id: ShortcutId): boolean {
  return comboFromEvent(e) === current[id]
}
