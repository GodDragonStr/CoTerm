import { useEffect, useState } from 'react'
import { T } from './theme.js'

/**
 * 元素拾取模式（Alt+Shift 开启，点击任意控件即可复制其定位器）。
 *
 * 目的：用户反馈 UI 问题时，不必截图比划"左边那个按钮"，
 * 直接把 `[data-testid="..."]` 或 CSS 选择器发回来，改起来零歧义。
 */
export function ElementPicker(): JSX.Element | null {
  const [picking, setPicking] = useState(false)
  const [toast, setToast] = useState<string | undefined>()

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.altKey && e.shiftKey && (e.key === 'P' || e.key === 'p')) {
        e.preventDefault()
        setPicking((v) => {
          const next = !v
          setToast(next ? '拾取模式：点击任意控件可复制其选择器（Esc 退出）' : undefined)
          return next
        })
      }
      if (e.key === 'Escape' && picking) {
        setPicking(false)
        setToast(undefined)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [picking])

  useEffect(() => {
    if (!picking) return
    const onClick = (e: MouseEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      const target = e.target as HTMLElement | null
      if (target === null) return
      const withTestId = target.closest('[data-testid]') as HTMLElement | null
      const el = withTestId ?? target
      const testId = el.getAttribute('data-testid')
      const label = (el.textContent ?? '').trim().slice(0, 24)
      const selector = testId !== null ? `[data-testid="${testId}"]` : cssPath(el)
      const payload = `${selector}${label === '' ? '' : `  // 文本: ${label}`}`
      void navigator.clipboard?.writeText(payload)
      setPicking(false)
      setToast(`已复制：${payload}`)
      setTimeout(() => setToast(undefined), 4000)
    }
    document.addEventListener('click', onClick, true)
    document.body.style.cursor = 'crosshair'
    return () => {
      document.removeEventListener('click', onClick, true)
      document.body.style.cursor = ''
    }
  }, [picking])

  if (toast === undefined) return null
  return (
    <div
      data-testid="picker-toast"
      style={{
        position: 'fixed',
        left: '50%',
        bottom: 40,
        transform: 'translateX(-50%)',
        background: T.color.panelAlt,
        border: `1px solid ${T.color.accent}`,
        borderRadius: T.radius.md,
        padding: `${T.space.sm}px ${T.space.md}px`,
        color: T.color.text,
        fontSize: T.font.size.sm,
        boxShadow: T.shadow.md,
        zIndex: 200,
        maxWidth: '80vw',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      }}
    >
      {toast}
    </div>
  )
}

/** 没有 testid 时生成一个可读的 CSS 路径。 */
function cssPath(el: HTMLElement): string {
  const parts: string[] = []
  let node: HTMLElement | null = el
  while (node !== null && parts.length < 5) {
    const tag = node.tagName.toLowerCase()
    const cls = (node.className !== '' && typeof node.className === 'string' ? `.${node.className.trim().split(/\s+/).join('.')}` : '')
    parts.unshift(`${tag}${cls}`)
    node = node.parentElement
  }
  return parts.join(' > ')
}
