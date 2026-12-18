import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { T } from './theme.js'

export interface MenuItem {
  label: string
  onClick: () => void
  testId?: string
  title?: string
  disabled?: boolean
  checked?: boolean
}

export interface MenuProps {
  label: string
  title?: string
  testId?: string
  items: MenuItem[]
}

/** 下拉菜单按钮：菜单用 Portal 渲染到 body，fixed 定位，避免被父容器裁剪/遮挡。 */
export function Menu({ label, title, testId, items }: MenuProps): JSX.Element {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | undefined>()
  const btnRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const place = (): void => {
      const r = btnRef.current?.getBoundingClientRect()
      if (r === undefined) return
      const est = Math.min(360, items.length * 30 + 10)
      const maxHeight = Math.max(120, Math.min(est, window.innerHeight - 16))
      const top = r.bottom + 4 + maxHeight <= window.innerHeight ? r.bottom + 4 : Math.max(8, r.top - maxHeight - 4)
      const left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - 220))
      setPos({ left, top, maxHeight })
    }
    place()
    const onDoc = (e: MouseEvent): void => {
      const target = e.target as Node
      if (btnRef.current?.contains(target) === true) return
      if (menuRef.current?.contains(target) === true) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    const onResize = (): void => place()
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onResize, true)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onResize, true)
    }
  }, [open, items.length])

  return (
    <div style={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}>
      <button
        ref={btnRef}
        type="button"
        data-testid={testId}
        title={title}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        style={{
          background: open ? T.color.panelAlt : 'transparent',
          border: `1px solid ${open ? T.color.borderStrong : 'transparent'}`,
          color: open ? T.color.text : T.color.textDim,
          cursor: 'pointer',
          fontSize: T.font.size.sm,
          padding: '2px 7px',
          height: 24,
          borderRadius: T.radius.sm,
        }}
      >
        {label} ▾
      </button>
      {open &&
        pos !== undefined &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            data-testid={testId !== undefined ? `${testId}-menu` : undefined}
            style={{
              position: 'fixed',
              left: pos.left,
              top: pos.top,
              maxHeight: pos.maxHeight,
              overflowY: 'auto',
              minWidth: 204,
              background: T.color.panelAlt,
              border: `1px solid ${T.color.borderStrong}`,
              borderRadius: T.radius.md,
              boxShadow: '0 12px 32px rgba(0, 0, 0, 0.5)',
              zIndex: 9999,
              padding: 4,
            }}
          >
            {items.map((it, i) => (
              <button
                key={`${i}-${it.label}`}
                type="button"
                role="menuitem"
                className="ct-menu-item"
                data-testid={it.testId}
                title={it.title}
                disabled={it.disabled === true}
                onClick={() => {
                  setOpen(false)
                  it.onClick()
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 7,
                  width: '100%',
                  textAlign: 'left',
                  padding: '6px 9px',
                  background: 'transparent',
                  border: 'none',
                  borderRadius: T.radius.sm,
                  color: it.disabled === true ? T.color.textFaint : T.color.text,
                  fontSize: T.font.size.sm,
                  cursor: it.disabled === true ? 'not-allowed' : 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                <span style={{ width: 12, color: T.color.accent }}>{it.checked === true ? '✓' : ''}</span>
                <span>{it.label}</span>
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  )
}
