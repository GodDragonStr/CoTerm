import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import type { SessionContent } from '@coterm/record'
import { createXtermHighlightController, initHighlightRules, subscribeHighlightRules } from '../highlight/highlight.js'

export interface ReplayViewProps {
  content: SessionContent
  onClose: () => void
}

/**
 * 历史会话回放：只读终端，按 `stream.cast` 的原始字节重放（保留颜色与控制序列）。
 * 不接输入——回放期绝不允许往设备发任何东西。
 */
export function ReplayView({ content, onClose }: ReplayViewProps): JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [loading, setLoading] = useState(true)
  const termRef = useRef<import('@xterm/xterm').Terminal | null>(null)

  useEffect(() => {
    const host = hostRef.current
    if (host === null) return
    // 按容器宽度定列数：回放不该在宽屏上硬折成 80 列
    const cols = Math.max(40, Math.min(400, Math.floor(host.clientWidth / 8)))
    const term = new Terminal({ cols, rows: Math.max(10, Math.floor(host.clientHeight / 17)), scrollback: 50_000, disableStdin: true, cursorBlink: false, allowProposedApi: true })
    term.open(host)
    termRef.current = term
    initHighlightRules()
    const highlight = createXtermHighlightController(term)
    const offRender = term.onRender(() => highlight.sync())
    const offRules = subscribeHighlightRules(() => {
      highlight.invalidate()
      highlight.sync()
    })
    setLoading(true)

    // 大会话同步写入会冻结 UI：分块 + 让出主线程，先显示"加载中"
    const events = content.cast
    let i = 0
    const step = (): void => {
      const chunk = events.slice(i, i + 200)
      i += 200
      for (const event of chunk) term.write(event.data)
      if (i < events.length) setTimeout(step, 0)
      else setLoading(false)
    }
    const timer = setTimeout(step, 0)

    return () => {
      clearTimeout(timer)
      offRules()
      offRender.dispose()
      highlight.dispose()
      term.dispose()
      termRef.current = null
    }
  }, [content])

  const started = new Date(content.meta.startedAt).toLocaleString()
  const ratio = content.meta.counters.lines

  return (
    <div data-testid="replay-view" style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, background: '#0f1115' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 8px', background: '#0b0f13', fontSize: 12 }}>
        <strong>回放</strong>
        <span style={{ color: '#7b8794' }}>
          {content.meta.deviceId} · {started} · {ratio} 行 · {content.meta.closeReason ?? '未关闭'}
        </span>
        {loading && <span data-testid="replay-loading" style={{ color: '#e5c07b' }}>回放加载中…</span>}
        <button style={{ marginLeft: 'auto', fontSize: 11 }} onClick={onClose}>
          关闭
        </button>
      </div>
      <div ref={hostRef} style={{ flex: 1, background: '#101418', overflow: 'hidden' }} />
    </div>
  )
}
