import { useEffect, useState } from 'react'
import { T, buttonBase } from '../ui/theme.js'
import { SHORTCUT_DEFS, comboFromEvent, getShortcuts, resetShortcuts, setShortcut, subscribeShortcuts, type ShortcutId } from './shortcuts.js'

/** 快捷键设置标签页：可修改/重置；保存后立即生效并同步应用菜单。 */
export function ShortcutsView(): JSX.Element {
  const [combos, setCombos] = useState(getShortcuts())
  const [capturing, setCapturing] = useState<ShortcutId | undefined>()

  useEffect(() => subscribeShortcuts(() => setCombos(getShortcuts())), [])

  useEffect(() => {
    if (capturing === undefined) return
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setCapturing(undefined)
        return
      }
      if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return
      const combo = comboFromEvent(e)
      setShortcut(capturing, combo)
      setCapturing(undefined)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [capturing])

  return (
    <div data-testid="shortcuts-view" style={{ flex: 1, minWidth: 0, overflow: 'auto', background: T.color.bg, padding: T.space.lg }}>
      <div style={{ maxWidth: 720, display: 'flex', flexDirection: 'column', gap: T.space.md }}>
        <div>
          <h2 style={{ margin: 0, fontSize: T.font.size.xl }}>快捷键设置</h2>
          <div style={{ marginTop: 4, color: T.color.textFaint, fontSize: T.font.size.sm }}>
            点击「修改」后按下新的组合键（Esc 取消）。配置保存在本机并立即生效；应用菜单中合法的组合键会同步更新。
          </div>
        </div>
        <div style={{ border: `1px solid ${T.color.border}`, borderRadius: T.radius.sm, overflow: 'hidden' }}>
          {SHORTCUT_DEFS.map((d) => (
            <div
              key={d.id}
              data-testid={`shortcut-row-${d.id}`}
              style={{ display: 'flex', alignItems: 'center', gap: T.space.md, padding: `${T.space.sm}px ${T.space.md}px`, borderBottom: `1px solid ${T.color.border}`, fontSize: T.font.size.sm }}
            >
              <span style={{ flex: 1, color: T.color.text }}>{d.label}</span>
              <code
                data-testid={`shortcut-combo-${d.id}`}
                style={{ minWidth: 150, textAlign: 'center', padding: '3px 8px', borderRadius: T.radius.sm, border: `1px solid ${T.color.border}`, background: T.color.panel, color: capturing === d.id ? T.color.warn : T.color.accent, fontFamily: T.font.mono }}
              >
                {capturing === d.id ? '按下快捷键…' : (combos[d.id] ?? d.defaultCombo)}
              </code>
              <button type="button" data-testid={`shortcut-edit-${d.id}`} style={buttonBase} onClick={() => setCapturing(d.id)}>
                修改
              </button>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', gap: T.space.sm }}>
          <button type="button" data-testid="shortcut-reset" style={buttonBase} onClick={() => resetShortcuts()}>
            恢复默认
          </button>
        </div>
      </div>
    </div>
  )
}
