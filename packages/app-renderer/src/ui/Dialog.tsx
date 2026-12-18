import { useEffect, useRef } from 'react'
import { T } from './theme.js'

export interface DialogProps {
  title: string
  subtitle?: string
  onClose: () => void
  children: React.ReactNode
  /** 底部操作区（标准位置：右下角，主操作最右）。 */
  footer?: React.ReactNode
  width?: number
  testId?: string
}

/**
 * 标准模态对话框：遮罩 + 居中卡片 + Esc 关闭 + 初始焦点 + 焦点不外逃。
 * 桌面软件的连接/编辑类表单都应该是模态的，而不是塞在侧边抽屉里。
 */
export function Dialog({ title, subtitle, onClose, children, footer, width = 520, testId }: DialogProps): JSX.Element {
  const cardRef = useRef<HTMLDivElement | null>(null)
  // onClose 每次父渲染都是新函数：用 ref 固定，避免 effect 反复重跑（会反复抢焦点、反复装卸监听）
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onCloseRef.current()
      }
      if (e.key === 'Tab' && cardRef.current !== null) {
        const focusables = cardRef.current.querySelectorAll<HTMLElement>(
          'input, select, textarea, button, [tabindex]:not([tabindex="-1"])',
        )
        const list = [...focusables].filter((el) => !el.hasAttribute('disabled'))
        if (list.length === 0) return
        const first = list[0] as HTMLElement
        const last = list[list.length - 1] as HTMLElement
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', onKey, true)
    const firstInput = cardRef.current?.querySelector<HTMLElement>('input, select')
    firstInput?.focus()
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  return (
    <div
      data-testid="dialog-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(3, 5, 9, 0.78)',
        backdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        zIndex: 100,
        fontFamily: T.font.ui,
      }}
    >
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
        style={{
          width,
          maxWidth: '94vw',
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
          background: T.color.panel,
          border: `1px solid ${T.color.borderStrong}`,
          borderRadius: 14,
          boxShadow: '0 28px 80px rgba(0, 0, 0, 0.62), 0 0 0 1px rgba(0, 0, 0, 0.35)',
          animation: 'coterm-dialog-in 140ms cubic-bezier(0.2, 0, 0.2, 1)',
          overflow: 'hidden',
        }}
      >
        <header style={{ padding: '18px 22px 13px', borderBottom: `1px solid ${T.color.border}`, display: 'flex', alignItems: 'flex-start', gap: T.space.md }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 16, fontWeight: 600, letterSpacing: '-0.01em', color: T.color.text, lineHeight: 1.35 }}>{title}</div>
            {subtitle !== undefined && <div style={{ marginTop: 4, fontSize: T.font.size.sm, color: T.color.textFaint, lineHeight: 1.4 }}>{subtitle}</div>}
          </div>
          <button
            type="button"
            aria-label="关闭"
            data-testid="dialog-close"
            className="ct-dialog-close"
            onClick={() => onCloseRef.current()}
            style={{ flex: '0 0 auto', width: 28, height: 28, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1, borderRadius: 6, border: '1px solid transparent', background: 'transparent', color: T.color.textFaint, fontSize: 18, cursor: 'pointer' }}
          >
            ×
          </button>
        </header>
        <div style={{ padding: '6px 22px 18px', overflow: 'auto', flex: 1 }}>{children}</div>
        {footer !== undefined && (
          <footer
            style={{
              display: 'flex',
              justifyContent: 'flex-end',
              gap: T.space.sm,
              padding: `${T.space.md}px ${T.space.xl}px`,
              borderTop: `1px solid ${T.color.border}`,
              background: T.color.panelAlt,
            }}
          >
            {footer}
          </footer>
        )}
      </div>
    </div>
  )
}
