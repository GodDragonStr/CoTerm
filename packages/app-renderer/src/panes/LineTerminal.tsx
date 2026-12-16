import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { TranscriptLine } from '@coterm/core/transcript/types'
import { buildScreenRows, sliceSpans, type ScreenRow } from './rows.js'
import { backspace as editorBackspace, deleteAtCursor, emptyEdit, insertChar, moveCursor, moveTo, type EditState } from './editor.js'

export interface LineTerminalProps {
  sessionId: string
  /** 长行处理：true=自动换行（默认），false=横向滚动。 */
  wrap?: boolean
  onData: (data: string) => void
  onResize?: (cols: number, rows: number) => void
  /** 是否把方向键序列发给设备（↑/↓ 历史命令、←/→ 行内编辑）。 */
  sendArrows?: boolean
  /** 大段粘贴交给上层分块发送（可中断、带进度）；不传则直接透传。 */
  onPasteText?: (text: string) => void
  /** 时间戳模式：绝对时钟 / 相对会话起点。 */
  timeMode?: 'clock' | 'relative'
  /** 跳转到某逻辑行（点击高亮命中时触发；ts 变化即重新跳转）。 */
  jumpTo?: { n: number; ts: number }
}

const ROW_HEIGHT = 20
const FONT_SIZE = 13
const GUTTER_WIDTH = 116
const MAX_LINES = 100_000

const ARROW_SEQ: Record<string, string> = {
  ArrowUp: '\x1b[A',
  ArrowDown: '\x1b[B',
  ArrowRight: '\x1b[C',
  ArrowLeft: '\x1b[D',
}

/**
 * 自绘行式终端。
 *
 * 交互要点（对应 ui-audit P0）：
 * - 滚动：视口位置是 **state**（onScroll 驱动），虚拟窗口随滚动重渲染；
 *   focus() 一律 preventScroll，避免隐藏输入把容器拉回顶部。
 * - 选中/复制：mouseup 时若已有选区则**不**抢焦点；Ctrl+Shift+C 复制当前选区。
 * - 粘贴：onPaste 直接透传（\n 归一为 \r）。
 * - 方向键：sendArrows 开启时发 ESC 序列（路由器历史命令/行内编辑）。
 */
export function LineTerminal({ sessionId, onData, onResize, sendArrows = true, timeMode = 'clock', jumpTo, wrap = true, onPasteText }: LineTerminalProps): JSX.Element {
  const linesRef = useRef<TranscriptLine[]>([])
  const [version, setVersion] = useState(0)
  const [partial, setPartial] = useState('')
  const [partialSpans, setPartialSpans] = useState<Array<{ start: number; end: number; style: { fg?: string; bg?: string; bold?: boolean } }>>([])
  // 本地输入行（含光标位置）：左右键只在本地移动，不向设备发 CSI
  const [edit, setEdit] = useState<EditState>(() => emptyEdit())
  const editRef = useRef<EditState>({ buf: '', cursor: 0 })
  const [fontSize, setFontSize] = useState(FONT_SIZE)

  const [cols, setCols] = useState(120)
  const [visibleRows, setVisibleRows] = useState(24)
  const [scrollTop, setScrollTop] = useState(0)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const stickToBottom = useRef(true)
  const rafPending = useRef(false)
  const sessionStart = useRef<number | undefined>(undefined)

  // 增量行：只有列宽变化才整体重算（真机刷屏时每帧重建 4000 行会卡死）
  const effectiveCols = wrap ? cols : 100_000
  const rowsCache = useRef<{ cols: number; rows: ScreenRow[]; builtFrom: number }>({ cols: -1, rows: [], builtFrom: 0 })
  if (rowsCache.current.cols !== effectiveCols) {
    rowsCache.current = { cols: effectiveCols, rows: buildScreenRows(linesRef.current, effectiveCols), builtFrom: linesRef.current.length }
  } else if (rowsCache.current.builtFrom < linesRef.current.length) {
    const fresh = linesRef.current.slice(rowsCache.current.builtFrom)
    rowsCache.current.rows = [...rowsCache.current.rows, ...buildScreenRows(fresh, effectiveCols)]
    rowsCache.current.builtFrom = linesRef.current.length
  }
  // version 变化才重渲染（行数据在 ref 里）
  void version
  const rows = rowsCache.current.rows
  // 设备回显作为参考显示；本地编辑缓冲是当前行的权威内容
  // 设备优先：Tab/? 之后设备会重画整行，此时必须以设备内容为准（真实终端就是这么工作的）
  const deviceOwnsLine = partial !== '' && partial.endsWith(edit.buf)
  const currentLine = deviceOwnsLine ? partial : `${partial}${edit.buf}`
  // 输入行也必须按列宽折行：超长命令/粘贴内容不能溢出压到时间戳
  const partialRows = currentLine === '' ? [] : buildScreenRows([{ n: 0, t: 0, text: currentLine, raw: currentLine, wrapped: false, kind: 'command', ...(partialSpans.length > 0 ? { spans: partialSpans } : {}) }], effectiveCols)
  // 光标在整行中的绝对列（提示符 + 已输入部分）
  const caretCol = deviceOwnsLine ? -1 : partial.length + edit.cursor
  const totalRows = rows.length + partialRows.length

  // 行号去重：replay 与 live 推送之间可能重叠，n 是唯一且单调的
  const lastNRef = useRef(0)
  const rafRef = useRef(false)
  const appendLines = useCallback((batch: TranscriptLine[]): void => {
    if (batch.length === 0) return
    if (sessionStart.current === undefined) sessionStart.current = batch[0]?.t
    const store = linesRef.current
    for (const l of batch) {
      if (l.n <= lastNRef.current) continue
      lastNRef.current = l.n
      store.push(l)
    }
    if (store.length > MAX_LINES) {
      const drop = store.length - MAX_LINES
      store.splice(0, drop)
      // 裁剪后必须同步行缓存下标，否则 builtFrom 永远大于长度、新行再也不会渲染
      const cache = rowsCache.current
      cache.builtFrom = Math.max(0, cache.builtFrom - drop)
      cache.rows = cache.rows.slice(Math.min(drop, cache.rows.length))
    }
    // 每帧最多触发一次渲染：刷屏时 700 个 chunk 只换来 ~60 次 React 更新
    if (rafRef.current) return
    rafRef.current = true
    requestAnimationFrame(() => {
      rafRef.current = false
      setVersion((v) => v + 1)
    })
  }, [])

  useEffect(() => {
    // 登录 banner 在订阅前就已推送过：取回缓冲（主进程 replayLines）
    void window.coterm?.replayLines(sessionId).then((batch) => {
      if (batch !== undefined) appendLines(batch as TranscriptLine[])
    })
    const offLines = window.coterm?.onLines(sessionId, (batch) => appendLines(batch))
    const offPartial = window.coterm?.onPartial(sessionId, (text, spans) => {
      setPartial(text)
      setPartialSpans((spans ?? []) as typeof partialSpans)
      // 设备回显是权威：把"提示符之后的部分"同步成本地缓冲（? 重画整行也走这条）
      const prev = editRef.current
      // 中间态 partial（帮助列表等）不参与本地缓冲同步
      if (!looksLikePromptLine(text)) return
      const tail = deviceTail(text, prev.buf)
      // 设备回显落后（是本地缓冲的前缀）时不能覆盖用户刚输入的内容
      const lagging = tail.length < prev.buf.length && prev.buf.startsWith(tail)
      if (!lagging && tail !== prev.buf) {
        // 设备重画（如 `?`）：内容以设备为准；若新旧内容前缀一致，尽量保住光标位置
        const cursor = prev.buf !== '' && tail.startsWith(prev.buf) ? Math.min(prev.cursor, tail.length) : tail.length
        editRef.current = { buf: tail, cursor }
        setEdit(editRef.current)
      }
    })
    return () => {
      offLines?.()
      offPartial?.()
    }
  }, [sessionId, appendLines])

  // 尺寸 → 列数/可见行数
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (el === null) return
    const measure = (): void => {
      const height = el.clientHeight
      const width = el.clientWidth - GUTTER_WIDTH
      const charWidthPx = measureCharWidth(el)
      // 安全余量：CJK 字符在回退字体里往往比 2×等宽字符更宽，
      // 按估算列数折行会导致最后几个字符被 overflow:hidden 剪掉（"信息不全"）。
      const nextCols = Math.max(20, Math.floor((width - 12) / charWidthPx) - 1)
      const nextRows = Math.max(5, Math.floor(height / ROW_HEIGHT))
      setCols((c) => (c === nextCols ? c : nextCols))
      setVisibleRows((r) => (r === nextRows ? r : nextRows))
      onResizeRef.current?.(nextCols, nextRows)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const onResizeRef = useRef(onResize)
  onResizeRef.current = onResize

  // 滚动 → 视口 state（rAF 合帧），虚拟窗口由 state 驱动（P0#3 根修）
  const onDataRef = useRef(onData)
  onDataRef.current = onData

  /** 同步提交编辑状态：ref 立即更新、state 触发渲染、发送动作在状态之外执行。 */
  const commitEdit = useCallback((next: EditState, send: string): void => {
    editRef.current = next
    setEdit(next)
    if (send !== '') onDataRef.current(send)
  }, [])

  const onScroll = useCallback(() => {
    const el = scrollRef.current
    if (el === null) return
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < ROW_HEIGHT * 2
    if (rafPending.current) return
    rafPending.current = true
    requestAnimationFrame(() => {
      rafPending.current = false
      setScrollTop(scrollRef.current?.scrollTop ?? 0)
    })
  }, [])

  // 内容增长后：贴底跟随；否则保持用户视口
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (el === null) return
    if (stickToBottom.current) el.scrollTop = el.scrollHeight
  }, [totalRows, cols])

  // 高亮命中跳转：滚到目标行并短暂闪烁
  useEffect(() => {
    if (jumpTo === undefined) return
    const index = rows.findIndex((r) => r.n === jumpTo.n)
    const el = scrollRef.current
    if (index < 0 || el === null) return
    stickToBottom.current = false
    el.scrollTop = Math.max(0, index * ROW_HEIGHT - ROW_HEIGHT * 2)
    setScrollTop(el.scrollTop)
  }, [jumpTo, rows])

  /** mouseup 时按"是否有选区"决定是否抢焦点：拖选存活，点按即输入。 */
  const onMouseUp = useCallback((): void => {
    const sel = document.getSelection()
    if (sel !== null && sel.toString().trim() !== '') return
    inputRef.current?.focus({ preventScroll: true })
  }, [])

  const copySelection = useCallback((): void => {
    const text = document.getSelection()?.toString() ?? ''
    if (text === '') return
    void navigator.clipboard?.writeText(text)
  }, [])

  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>): void => {
    // 事件从隐藏 input 冒泡到容器时会重复处理：只由最内层处理一次
    if ((e.target as HTMLElement).id === 'coterm-key-input' && e.currentTarget !== e.target) return
    const current = editRef.current
    // IME 组合中不发送（P4#26）
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      // 需求：左右键只移动光标，绝不能把 CSI 发给设备（会变乱码/重复字符）
      e.preventDefault()
      commitEdit(moveCursor(current, e.key === 'ArrowLeft' ? -1 : 1), '')
      return
    }
    if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      commitEdit(moveTo(current, e.key === 'Home' ? 'home' : 'end'), '')
      return
    }
    if (e.key === 'Delete') {
      e.preventDefault()
      const r = deleteAtCursor(current)
      commitEdit(r.state, r.send)
      return
    }
    if (e.ctrlKey && e.shiftKey && (e.key === 'C' || e.key === 'c')) {
      e.preventDefault()
      copySelection()
      return
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === 'Enter') {
      e.preventDefault()
      commitEdit(emptyEdit(), '\r')
      return
    }
    if (e.key === 'Backspace') {
      e.preventDefault()
      const r = editorBackspace(current)
      commitEdit(r.state, r.send)
      return
    }
    if (e.key === 'Tab') {
      e.preventDefault()
      onData('\t')
      return
    }
    if (sendArrows && ARROW_SEQ[e.key] !== undefined) {
      e.preventDefault()
      onData(ARROW_SEQ[e.key] as string)
      return
    }
    if (e.key.length === 1) {
      e.preventDefault()
      const r = insertChar(current, e.key)
      commitEdit(r.state, r.send)
    }
  }

  const onPaste = (e: React.ClipboardEvent<HTMLElement>): void => {
    e.preventDefault()
    const text = e.clipboardData.getData('text/plain')
    if (text === '') return
    // 大段粘贴交给上层分块（可中断）；没有回调时退化为一次性发送
    if (onPasteText !== undefined) onPasteText(text)
    else onData(text.replace(/\r\n?/g, '\r'))
  }

  // 视口 state 驱动虚拟窗口
  // 渲染时直接读 DOM 的 scrollTop：state 经 rAF 合帧会滞后一帧，
  // 刷屏时窗口会指向旧位置，表现为"内容缺一段"。
  const liveScrollTop = scrollRef.current?.scrollTop ?? scrollTop
  const offset = Math.max(0, Math.floor(liveScrollTop / ROW_HEIGHT))
  const start = Math.max(0, offset - 30)
  const end = Math.min(rows.length, offset + visibleRows + 30)
  const slice = rows.slice(start, end)

  return (
    <div
      data-testid="line-terminal"
      tabIndex={0}
      onKeyDown={onKeyDown}
      onMouseDown={() => inputRef.current?.focus({ preventScroll: true })}
      onMouseUp={onMouseUp}
      style={{ display: 'flex', flex: 1, minWidth: 0, minHeight: 0, position: 'relative', background: '#101418', outline: 'none' }}
    >
      <div
        ref={scrollRef}
        data-testid="screen"
        onScroll={onScroll}
        onWheel={(e) => {
          if (!e.ctrlKey) return
          e.preventDefault()
          setFontSize((f) => Math.max(9, Math.min(24, f + (e.deltaY < 0 ? 1 : -1))))
        }}
        style={{ flex: 1, minWidth: 0, overflowY: 'auto', overflowX: wrap ? 'hidden' : 'auto', fontFamily: '"DejaVu Sans Mono", ui-monospace, monospace', fontSize, lineHeight: `${ROW_HEIGHT}px`, color: '#d6dde6' }}

      >
        <div style={{ height: start * ROW_HEIGHT, ...(wrap ? {} : { minWidth: 'max-content' }) }} />
        {slice.map((row, i) => (
          <RowView key={`${start + i}`} row={row} index={start + i} timeMode={timeMode} baseMs={sessionStart.current ?? undefined} wrap={wrap} />
        ))}
        <div style={{ height: Math.max(0, (rows.length - end) * ROW_HEIGHT) }} />
        {partialRows.map((row, i) => {
          const rowStart = caretRowStartColumn(partialRows, i)
          const localCaret = Math.max(0, Math.min(row.text.length, caretCol - rowStart))
          const isCaretRow = caretCol >= 0 && i === caretRowIndex(partialRows, caretCol)
          return (
            <div
              key={`p${i}`}
              data-testid="partial-row"
              style={{ display: 'flex', whiteSpace: 'pre', height: ROW_HEIGHT, overflow: 'hidden' }}
            >
              <span
                data-testid="gutter-cell"
                style={{ width: GUTTER_WIDTH, flex: `0 0 ${GUTTER_WIDTH}px`, display: 'flex', gap: 6, color: '#4ec9b0', background: '#0b0f13', paddingLeft: 6, userSelect: 'none' }}
              >
                <span style={{ width: 44, textAlign: 'right' }}>›</span>
                <span style={{ color: '#3d4650' }}>输入</span>
              </span>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', color: '#d6dde6' }}>
                {isCaretRow ? renderWithCaret(row, localCaret) : renderText(row)}
              </span>
            </div>
          )
        })}
        <div style={{ height: ROW_HEIGHT }} />
      </div>

      <input
        ref={inputRef}
        data-testid="key-input"
        id="coterm-key-input"
        aria-label="终端输入"
        autoFocus
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        style={{ position: 'absolute', opacity: 0, width: 1, height: 1, left: 0, top: 0, border: 'none', outline: 'none' }}
      />
    </div>
  )
}

function RowView({ row, index, timeMode, baseMs, wrap = true }: { row: ScreenRow; index: number; timeMode: 'clock' | 'relative'; baseMs?: number; wrap?: boolean }): JSX.Element {
  return (
    <div
      data-testid="screen-row"
      data-line={row.n === null ? '' : String(row.n)}
      title={row.t === null ? undefined : new Date(row.t).toISOString()}
      data-row={index}
      style={{ display: 'flex', whiteSpace: 'pre', height: ROW_HEIGHT }}
    >
      <span
        data-testid="gutter-cell"
        data-gutter-n={row.n === null ? '' : String(row.n)}
        style={{
          width: GUTTER_WIDTH,
          flex: `0 0 ${GUTTER_WIDTH}px`,
          display: 'flex',
          gap: 6,
          justifyContent: 'flex-end',
          paddingRight: 10,
          color: row.n === null ? '#3d4650' : '#6d7987',
          background: '#0b0f13',
          borderRight: '1px solid #151b22',
          userSelect: 'none',
        }}
      >
        <span style={{ width: 38, textAlign: 'right' }}>{row.n ?? ''}</span>
        <span style={{ color: '#5a6470' }}>{row.t === null ? '' : formatTime(row.t, timeMode, baseMs)}</span>
      </span>
      <span style={{ flex: 1, minWidth: 0, overflow: wrap ? 'hidden' : 'visible', whiteSpace: 'pre' }}>
        {renderText(row)}
      </span>
    </div>
  )
}

function renderText(row: ScreenRow): JSX.Element[] | string {
  if (row.spans.length === 0) return row.text
  const out: JSX.Element[] = []
  let cursor = 0
  row.spans.forEach((span, i) => {
    // 游标夹紧：上游即使送来重叠 span，也不会把同段文字画两遍
    const start = Math.max(span.start, cursor)
    const end = Math.max(start, span.end)
    if (end <= start) return
    if (start > cursor) out.push(<span key={`t${i}`}>{row.text.slice(cursor, start)}</span>)
    out.push(
      <span
        key={`s${i}`}
        data-span={row.text.slice(start, end)}
        style={{
          ...(span.style.fg === undefined ? {} : { color: span.style.fg }),
          ...(span.style.bg === undefined ? {} : { background: span.style.bg }),
          ...(span.style.bold === true ? { fontWeight: 700 } : {}),
        }}
      >
        {row.text.slice(start, end)}
      </span>,
    )
    cursor = end
  })
  if (cursor < row.text.length) out.push(<span key="tail">{row.text.slice(cursor)}</span>)
  return out
}

/** 用与终端相同的字体实测一个等宽字符的像素宽度。 */
function measureCharWidth(el: HTMLElement): number {
  const style = getComputedStyle(el)
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (ctx === null) return FONT_SIZE * 0.6
  ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  const w = ctx.measureText('M').width
  return w > 0 ? w : FONT_SIZE * 0.6
}

function formatTime(t: number, mode: 'clock' | 'relative', baseMs?: number): string {
  if (mode === 'relative') {
    const base = baseMs ?? t
    return `+${((t - base) / 1000).toFixed(3)}s`
  }
  const d = new Date(t)
  const pad = (v: number, w = 2): string => String(v).padStart(w, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** 从设备回显里取出"提示符之后"的输入部分，用于同步本地编辑缓冲。 */
/**
 * 该 partial 是否可能是"提示符 + 输入"行。
 *
 * 按 `?` 时设备会先吐帮助列表（中间态 partial 常常是 `  car-statistics  card …`，
 * 以空格开头、含多列对齐），若把它并入本地缓冲，输入区就会被污染——
 * 这就是"按 ? 后输入区异常、配合左右/退格更乱"的根因。
 */
export function looksLikePromptLine(partial: string): boolean {
  if (partial === '') return true
  if (/^\s/.test(partial)) return false // 帮助/缩进输出
  return /[>#\])\s]*[^\r\n]*$/.test(partial)
}

export function deviceTail(partial: string, known: string): string {
  // 设备还没回显（partial 为空）：保留本地缓冲，不能把用户刚打的字抹掉
  if (partial === '') return known
  if (known !== '' && partial.endsWith(known)) return known
  // 设备重画整行（如 `?`）：取最后一个提示符之后的内容
  const m = /[>#\]()]\s*([^\r\n]*)$/.exec(partial)
  if (m !== null && m[1] !== undefined) return m[1]
  return partial
}

/** 输入行在屏幕上的行号（含换行情况下光标所在行）。 */
function caretRowIndex(rows: ScreenRow[], caretCol: number): number {
  let acc = 0
  for (let i = 0; i < rows.length; i++) {
    const len = (rows[i] as ScreenRow).text.length
    if (caretCol <= acc + len) return i
    acc += len
  }
  return Math.max(0, rows.length - 1)
}

function caretRowStartColumn(rows: ScreenRow[], index: number): number {
  let acc = 0
  for (let i = 0; i < index; i++) acc += (rows[i] as ScreenRow).text.length
  return acc
}



/** 在指定列插入可见光标块，并保留光标两侧的高亮。 */
function renderWithCaret(row: ScreenRow, caret: number): JSX.Element[] {
  const before: ScreenRow = { ...row, text: row.text.slice(0, caret), spans: sliceSpans(row.spans, 0, caret) }
  const after: ScreenRow = {
    ...row,
    text: row.text.slice(caret),
    spans: sliceSpans(row.spans, caret, row.text.length).map((sp) => ({ ...sp, start: sp.start - 0, end: sp.end })),
  }
  return [
    <span key="b">{renderText(before)}</span>,
    <span key="c" data-testid="caret" style={{ background: '#4ec9b0', color: '#101418' }}>
      {after.text.length > 0 ? after.text.slice(0, 1) : ' '}
    </span>,
    <span key="a">{renderText({ ...after, text: after.text.slice(1) })}</span>,
  ]
}
