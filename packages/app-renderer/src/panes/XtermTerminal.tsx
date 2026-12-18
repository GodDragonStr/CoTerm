import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import type { IDecoration, IMarker } from '@xterm/xterm'
import { createXtermHighlightController, initHighlightRules, subscribeHighlightRules, type XtermHighlightController } from '../highlight/highlight.js'
import { eventMatches } from '../settings/shortcuts.js'
import { FitAddon } from '@xterm/addon-fit'
import type { TranscriptLine } from '@coterm/core/transcript/types'
import { T } from '../ui/theme.js'

import { filterBytes } from './bytes.js'
import { registerTerminal } from './terminal-registry.js'

export interface XtermTerminalProps {
  sessionId: string
  /** 窗格 id（分屏/拖拽后用于定位复制粘贴）。 */
  paneId?: string
  /** 是否为当前可见标签：隐藏标签保持挂载但不参与布局/测试可见性。 */
  active?: boolean
  onData: (data: string) => void
  onResize: (cols: number, rows: number) => void
  /** 大段粘贴走分块通道（可中断），单行粘贴直接透传。 */
  onPasteText?: (text: string) => void
  fontSize?: number
}

interface GutterRow {
  bufferY: number
  n: number | null
  t: number | null
  ai: boolean
}

/**
 * 终端屏幕层：**xterm.js 直接渲染设备字节流**（与 Tabby/iTerm 同一路线）。
 *
 * 这样 Tab 补全、`?` 帮助、退格、CR 覆盖、颜色、光标，全部由 VT 解释器按真实语义处理，
 * 不再有"本地输入缓冲和设备重画打架"的问题。
 *
 * 行号/时间戳是 CoTerm 的差异点：用一条与 xterm 行高对齐的侧栏，
 * 把缓冲区里的**逻辑行**（非折行续行）映射到会话记录里的行号与到达时间。
 */
export function XtermTerminal({ sessionId, paneId, active = true, onData, onResize, onPasteText, fontSize = 13 }: XtermTerminalProps): JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const doFitRef = useRef<() => void>(() => undefined)
  const linesRef = useRef<TranscriptLine[]>([])
  const lastNRef = useRef(0)
  const [gutter, setGutter] = useState<GutterRow[]>([])
  const [rowHeight, setRowHeight] = useState(17)
  /** gutter 顶部留白：让行号栏首行与终端 `.xterm-rows` 首行在同一像素基线。 */
  const [gutterTopH, setGutterTopH] = useState(0)
  const gutterRef = useRef<HTMLDivElement | null>(null)
  const [cols, setCols] = useState(120)
  // 查找（Ctrl+F）：基于 xterm 实际缓冲区，匹配数上限 5000 防止海量数据卡顿
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findInfo, setFindInfo] = useState('')
  const [findPreview, setFindPreview] = useState('')
  const [findOverview, setFindOverview] = useState<{ ticks: Array<{ y: number }>; currentY: number } | undefined>()
  const findMatchesRef = useRef<Array<{ row: number; col: number; len: number }>>([])
  const findIndexRef = useRef(-1)
  const findTruncatedRef = useRef(false)
  const findOpenRef = useRef(false)
  const findDecoRef = useRef<Array<{ dec: IDecoration; marker: IMarker }>>([])
  const syncFindDecoRef = useRef<() => void>(() => {})
  const findInputRef = useRef<HTMLInputElement | null>(null)
  const openFindRef = useRef<() => void>(() => {})
  const [scrollGeom, setScrollGeom] = useState({ top: 0, height: 0, hasScroll: false })
  const dragRef = useRef<{ startY: number; startTop: number; trackH: number; total: number } | null>(null)
  const writtenRef = useRef<number[]>([])
  const lastSeqRef = useRef(0)
  const sizedRef = useRef(false)
  const readyRef = useRef(false)
  /** 待写字节队列：尺寸/重放未就绪时先攒着，就绪后一次性按顺序写入。 */
  const queueRef = useRef<Uint8Array[]>([])
  const queueBytesRef = useRef(0)
  const flowPausedRef = useRef(false)
  const drainScheduledRef = useRef(false)
  const gutterRafRef = useRef<number | null>(null)
  const lineByNRef = useRef<Map<number, TranscriptLine>>(new Map())
  const prevSessionRef = useRef<string>(sessionId)
  /** 同 pane 重连后新会话的行号偏移：在原屏幕内容下方继续编号，不清屏 */
  const lineOffsetRef = useRef(0)
  /** 本地清屏后缓冲区只剩顶部当前行 + 底部视口空行，行号对齐不再计入尾部空行。 */
  const clearedRef = useRef(false)
  const clearScreenRef = useRef<() => void>(() => {})
  // 回调放进 ref：App 传的是内联箭头函数，直接进 deps 会让 effect 每次渲染都重建终端
  const onDataRef = useRef(onData)
  onDataRef.current = onData
  const onResizeRef = useRef(onResize)
  onResizeRef.current = onResize
  const onPasteRef = useRef(onPasteText)
  onPasteRef.current = onPasteText

  // 复制/粘贴：Ctrl+Shift+C/V（终端里 Ctrl+C 必须留给 SIGINT）。
  const copyRef = useRef<() => void>(() => {})
  const pasteRef = useRef<() => void>(() => {})
  copyRef.current = (): void => {
    const sel = termRef.current?.getSelection() ?? ''
    if (sel !== '') void window.coterm?.clipboardWriteText?.(sel)
  }
  pasteRef.current = (): void => {
    void Promise.resolve(window.coterm?.clipboardReadText?.()).then((text) => {
      if (text === undefined || text === '') return
      if (text.length > 2048 && onPasteRef.current !== undefined) onPasteRef.current(text)
      else termRef.current?.paste(text)
    })
  }

  const FIND_MAX = 20000
  const computeFindOverview = (
    matches: Array<{ row: number }>,
    totalLines: number,
    cur: number,
  ): { ticks: Array<{ y: number }>; currentY: number } => {
    const BINS = 120
    const bins = new Set<number>()
    for (const m of matches) {
      bins.add(totalLines <= 1 ? 0 : Math.min(BINS - 1, Math.floor((m.row / (totalLines - 1)) * BINS)))
    }
    const ticks = [...bins].map((b) => ({ y: ((b + 0.5) / BINS) * 100 }))
    const cm = matches[cur]
    const currentY = cm === undefined || totalLines <= 1 ? 0 : (cm.row / (totalLines - 1)) * 100
    return { ticks, currentY }
  }
  const showFindMatch = (idx: number): void => {
    const term = termRef.current
    const m = findMatchesRef.current[idx]
    if (term === null || m === undefined) return
    term.scrollToLine(m.row)
    term.select(m.col, m.row, m.len)
    const total = findMatchesRef.current.length
    const buf = term.buffer.active
    setFindInfo(`${idx + 1}/${total}${findTruncatedRef.current ? '+' : ''}`)
    const lineText = buf.getLine(m.row)?.translateToString(true) ?? ''
    const from = Math.max(0, m.col - 28)
    const to = Math.min(lineText.length, m.col + m.len + 48)
    setFindPreview(`${from > 0 ? '…' : ''}${lineText.slice(from, to).trim()}${to < lineText.length ? '…' : ''}`)
    setFindOverview(computeFindOverview(findMatchesRef.current, buf.length, idx))
    scheduleGutterRef.current()
  }
  const runFind = (q: string): void => {
    const term = termRef.current
    if (term === null || q === '') {
      findMatchesRef.current = []
      findIndexRef.current = -1
      findTruncatedRef.current = false
      setFindInfo('')
      setFindPreview('')
      setFindOverview(undefined)
      scheduleGutterRef.current()
      return
    }
    const buf = term.buffer.active
    const needle = q.toLowerCase()
    const matches: Array<{ row: number; col: number; len: number }> = []
    let truncated = false
    for (let y = 0; y < buf.length; y++) {
      const line = buf.getLine(y)
      if (line === undefined) continue
      const lower = line.translateToString(true).toLowerCase()
      let at = lower.indexOf(needle)
      while (at >= 0) {
        matches.push({ row: y, col: at, len: q.length })
        if (matches.length >= FIND_MAX) {
          truncated = true
          break
        }
        at = lower.indexOf(needle, at + Math.max(1, needle.length))
      }
      if (truncated) break
    }
    findMatchesRef.current = matches
    findTruncatedRef.current = truncated
    findIndexRef.current = matches.length > 0 ? 0 : -1
    if (matches.length > 0) showFindMatch(0)
    else {
      setFindInfo('无匹配')
      setFindPreview('')
      setFindOverview(undefined)
      scheduleGutterRef.current()
    }
  }
  const stepFind = (delta: number): void => {
    const ms = findMatchesRef.current
    if (ms.length === 0) return
    const idx = (findIndexRef.current + delta + ms.length) % ms.length
    findIndexRef.current = idx
    showFindMatch(idx)
  }
  const closeFind = (): void => {
    setFindOpen(false)
    findOpenRef.current = false
    findMatchesRef.current = []
    findIndexRef.current = -1
    findTruncatedRef.current = false
    setFindInfo('')
    setFindPreview('')
    setFindOverview(undefined)
    syncFindDecoRef.current()
    termRef.current?.clearSelection()
    termRef.current?.focus()
  }
  openFindRef.current = (): void => {
    findOpenRef.current = true
    setFindOpen(true)
    setFindQuery('')
    setFindInfo('')
    setFindPreview('')
    setFindOverview(undefined)
    findMatchesRef.current = []
    findIndexRef.current = -1
    findTruncatedRef.current = false
    setTimeout(() => {
      findInputRef.current?.focus()
      findInputRef.current?.select()
    }, 0)
  }
  /** 视口内所有匹配都着色（当前匹配更亮），并随滚动/搜索更新。 */
  syncFindDecoRef.current = (): void => {
    const term = termRef.current
    if (term === null) return
    for (const d of findDecoRef.current) {
      try {
        d.dec.dispose()
      } catch {
        // ignore
      }
      try {
        d.marker.dispose()
      } catch {
        // ignore
      }
    }
    findDecoRef.current = []
    if (!findOpenRef.current) return
    const matches = findMatchesRef.current
    if (matches.length === 0) return
    const buffer = term.buffer.active
    if (buffer.type === 'alternate') return
    const top = buffer.viewportY
    const bottom = top + term.rows - 1
    let lo = 0
    let hi = matches.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if ((matches[mid]?.row ?? 0) < top) lo = mid + 1
      else hi = mid
    }
    const cur = findIndexRef.current
    for (let i = lo; i < matches.length; i++) {
      const m = matches[i]
      if (m === undefined || m.row > bottom) break
      let marker: IMarker | undefined
      try {
        marker = term.registerMarker(m.row - (buffer.baseY + buffer.cursorY))
      } catch {
        continue
      }
      if (marker === undefined) continue
      try {
        const dec = term.registerDecoration({
          marker,
          x: m.col,
          width: m.len,
          backgroundColor: i === cur ? '#c98a1b' : '#4a3b16',
          layer: 'bottom',
        })
        if (dec !== undefined) findDecoRef.current.push({ dec, marker })
        else marker.dispose()
      } catch {
        marker.dispose()
      }
    }
  }

  useEffect(() => {
    return registerTerminal(paneId ?? sessionId, {
      copy: () => copyRef.current(),
      paste: () => pasteRef.current(),
      focus: () => termRef.current?.focus(),
      openFind: () => openFindRef.current(),
      clearScreen: () => clearScreenRef.current(),
    })
  }, [paneId, sessionId])

  /** 高亮控制器：直接匹配 xterm 实际缓冲区可见行（不依赖 transcript 行号映射）。 */
  const hlRef = useRef<XtermHighlightController | null>(null)

  /** 缓冲区逻辑行 → 会话行号/时间的映射（折行续行不占号）。 */
  const rebuildGutter = useCallback((): void => {
    const term = termRef.current
    if (term === null) return
    if (hostRef.current === null || hostRef.current.clientWidth < 80 || hostRef.current.clientHeight < 80) return
    const buffer = term.buffer.active
    // 备用屏（screen -x / vim / less 等全屏程序）：流式行号与可视行不再对应，
    // 强行映射只会错位。此模式下不显示行号/时间戳，退出后自动恢复。
    const alt = buffer.type === 'alternate'
    const top = buffer.viewportY
    const height = term.rows
    const byN = lineByNRef.current
    const out: GutterRow[] = []
    // 统计缓冲区逻辑行数（xterm 用 isWrapped 标记折行续行）
    let scanEnd = buffer.length - 1
    let logicalCount = 0
    if (clearedRef.current) {
      // 清屏后当前行位于第 0 行，其后都是视口补空行，不能计入逻辑行数
      scanEnd = -1
      for (let y = buffer.length - 1; y >= 0; y--) {
        const line = buffer.getLine(y)
        if (line === undefined) continue
        if (line.translateToString(true) !== '') {
          scanEnd = y
          break
        }
      }
      for (let y = 0; y <= scanEnd; y++) {
        const line = buffer.getLine(y)
        if (line === undefined) break
        if (!line.isWrapped) logicalCount += 1
      }
    } else {
      for (let y = 0; y < buffer.length; y++) {
        const line = buffer.getLine(y)
        if (line === undefined) break
        if (!line.isWrapped) logicalCount += 1
      }
    }
    // 从缓冲区尾部取最多 4 个逻辑行文本，与 transcript 尾部对齐：
    // 无论滚动缓存多大（20k）或历史行被截断/限流，行号都以最新记录为锚点连续递增，避免错号。
    const tailBuf: string[] = []
    let groupText = ''
    for (let y = scanEnd; y >= 0 && tailBuf.length < 4; y--) {
      const line = buffer.getLine(y)
      if (line === undefined) break
      const text = line.translateToString(true)
      if (line.isWrapped) {
        groupText = text + groupText
      } else {
        tailBuf.push((text + groupText).trim())
        groupText = ''
      }
    }
    tailBuf.reverse()
    const lastN = lastNRef.current
    let baseN = lastN - (logicalCount - 1)
    if (lastN > 0 && logicalCount > 0 && tailBuf.length > 0) {
      let aligned = false
      for (const pending of [0, 1]) {
        const candBase = lastN - (logicalCount - 1 - pending)
        const endK = logicalCount - pending - 1
        let matches = 0
        let considered = 0
        for (let i = tailBuf.length - 1; i >= 0 && considered < 3; i--) {
          const k = endK - (tailBuf.length - 1 - i)
          if (k < 0) break
          const rec = byN.get(candBase + k)
          if (rec === undefined) continue
          considered += 1
          if (rec.text.trim() === (tailBuf[i] ?? '').trim()) matches += 1
        }
        if (considered > 0 && matches === considered) {
          baseN = candBase
          aligned = true
          break
        }
      }
      if (!aligned) {
        const lastRec = byN.get(lastN)
        const lastBufText = tailBuf[tailBuf.length - 1] ?? ''
        const pending = lastRec !== undefined && lastRec.text.trim() !== lastBufText ? 1 : 0
        baseN = lastN - (logicalCount - 1 - pending)
      }
    }
    // 刚连接尚无 transcript 记录时，按缓冲区逻辑行从 1 开始显示行号（时间戳留空），不让行号整列消失
    if (lastN <= 0) baseN = 1
    else if (baseN < 1) baseN = 1
    // 逐行扫描到视口，累积逻辑行号（xterm 用 isWrapped 标记折行续行）
    let logical = 0
    for (let y = 0; y <= top + height && y < buffer.length; y++) {
      const line = buffer.getLine(y)
      if (line === undefined) break
      const isContinuation = line.isWrapped
      if (!isContinuation) logical += 1
      if (y < top) continue
      const n = baseN + (logical - 1)
      const rec = byN.get(n)
      // 空行不编号：全屏程序退出后正常缓冲底部会有若干空行，若仍映射到 transcript 行，
      // 就会出现"底部多个空行也带行号"的错乱。只有真正有内容的行才给行号/时间戳。
      const empty = line.translateToString(true) === ''
      // 刷屏时行元数据可能被限流缺失：仍显示正确行号（时间戳留空），不再错位/消失
      const hide = isContinuation || n < 1 || alt || empty
      out.push({ bufferY: y, n: hide ? null : n, t: hide ? null : (rec?.t ?? null), ai: !hide && rec?.actor?.kind === 'ai' })
    }
    setGutter(out)
    {
      const total = buffer.baseY + term.rows
      const trackH = term.element?.querySelector('.xterm-screen')?.clientHeight ?? 0
      if (total > term.rows && trackH > 0) {
        const ratio = term.rows / total
        const height = Math.max(24, Math.round(trackH * ratio))
        const top = Math.round((trackH - height) * (buffer.viewportY / Math.max(1, buffer.baseY)))
        setScrollGeom({ top, height, hasScroll: true })
      } else {
        setScrollGeom({ top: 0, height: 0, hasScroll: false })
      }
    }
    const screen = term.element?.querySelector('.xterm-screen') as HTMLElement | null
    if (screen !== null && term.rows > 0) setRowHeight(screen.clientHeight / term.rows)
    hlRef.current?.sync()
    syncFindDecoRef.current()
  }, [])
  const scheduleGutterRef = useRef<() => void>(() => {})
  scheduleGutterRef.current = () => {
    if (gutterRafRef.current !== null) return
    gutterRafRef.current = requestAnimationFrame(() => {
      gutterRafRef.current = null
      rebuildGutter()
    })
  }

  clearScreenRef.current = (): void => {
    const term = termRef.current
    if (term === null) return
    // 仅清本地显示缓冲（保留当前行/输入，不向设备发送任何字节，不断开会话）
    clearedRef.current = true
    findMatchesRef.current = []
    findIndexRef.current = -1
    findTruncatedRef.current = false
    setFindInfo('')
    setFindPreview('')
    setFindOverview(undefined)
    syncFindDecoRef.current()
    term.clear()
    hlRef.current?.invalidate()
    term.focus()
    scheduleGutterRef.current()
  }

  useEffect(() => {
    const host = hostRef.current
    if (host === null) return
    host.innerHTML = ''
    const term = new Terminal({
      cols: 120,
      rows: 30,
      scrollback: 20_000,
      fontSize,
      fontFamily: T.font.mono,
      cursorBlink: true,
      convertEol: false,
      allowProposedApi: true,
      theme: {
        background: '#0f1115',
        foreground: '#e4e9f0',
        cursor: '#4c8de6',
        selectionBackground: '#2b3a52',
        black: '#1b2028',
        red: '#e05c63',
        green: '#3fa776',
        yellow: '#d7a24a',
        blue: '#4c8de6',
        magenta: '#b48ead',
        cyan: '#5aa7b8',
        white: '#e4e9f0',
      },
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(host)
    termRef.current = term
    initHighlightRules()
    const highlight = createXtermHighlightController(term)
    hlRef.current = highlight
    const offHighlightRules = subscribeHighlightRules(() => {
      highlight.invalidate()
      highlight.sync()
    })
    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type === 'keydown') {
        if (eventMatches(ev, 'find')) {
          ev.preventDefault()
          openFindRef.current()
          return false
        }
        if (eventMatches(ev, 'clear')) {
          ev.preventDefault()
          clearScreenRef.current()
          return false
        }
        if (eventMatches(ev, 'copy')) {
          ev.preventDefault()
          copyRef.current()
          return false
        }
        if (eventMatches(ev, 'paste')) {
          ev.preventDefault()
          pasteRef.current()
          return false
        }
      }
      return true
    })
    fitRef.current = fit
    let lastCols = 0
    let lastRows = 0
    let fitTimer: ReturnType<typeof setTimeout> | undefined
    const doFit = (): void => {
      fitTimer = undefined
      if (host.clientWidth < 80 || host.clientHeight < 80) return
      try {
        fit.fit()
      } catch {
        return
      }
      // 尺寸没变也不要提前 return：窗口/面板拖拽可能只改像素不改 cols/rows，
      // 但滚动条/行号栏几何仍需更新，否则会出现显示畸变。
      const changed = term.cols !== lastCols || term.rows !== lastRows
      if (changed) {
        lastCols = term.cols
        lastRows = term.rows
        sizedRef.current = true
        setCols(term.cols)
        onResizeRef.current(term.cols, term.rows)
        drainQueueRef.current()
      }
      rebuildGutter()
      const screenEl = term.element?.querySelector('.xterm-screen') as HTMLElement | null
      if (screenEl !== null && term.rows > 0) setRowHeight(screenEl.clientHeight / term.rows)
      // 行号栏纵向对齐：把 gutter 首行对到终端文字层（.xterm-rows）的实际行顶。
      // 宿主 padding + xterm padding 会让文字层下移若干像素，不对齐的话行号会整体偏高。
      const rowsEl = term.element?.querySelector('.xterm-rows') as HTMLElement | null
      const gutterEl = gutterRef.current
      if (rowsEl !== null && gutterEl !== null) {
        setGutterTopH(Math.max(0, Math.round(rowsEl.getBoundingClientRect().top - gutterEl.getBoundingClientRect().top)))
      }
    }
    const refit = (): void => {
      if (fitTimer !== undefined) return
      if (host.clientWidth < 80 || host.clientHeight < 80) return
      fitTimer = setTimeout(() => {
        requestAnimationFrame(doFit)
      }, 80)
    }
    doFitRef.current = doFit
    let tries = 0
    const tryFit = (): void => {
      tries += 1
      const w = host.clientWidth
      if (w < 80 && tries < 30) {
        setTimeout(tryFit, 50)
        return
      }
      doFit()
    }
    requestAnimationFrame(tryFit)
    const ro = new ResizeObserver(() => refit())
    ro.observe(host)

    const disposeData = term.onData((data) => {
      // 大段粘贴（多行）交给分块通道，避免冲垮设备输入缓冲
      if (data.length > 32 && data.includes('\r') && onPasteRef.current !== undefined) {
        onPasteRef.current(data)
        return
      }
      onDataRef.current(data)
    })
    const disposeScroll = term.onScroll(() => rebuildGutter())
    const disposeRender = term.onRender(() => scheduleGutterRef.current())

    window.addEventListener('resize', refit)

    return () => {
      window.removeEventListener('resize', refit)
      ro.disconnect()
      disposeData.dispose()
      disposeScroll.dispose()
      disposeRender.dispose()
      offHighlightRules()
      highlight.dispose()
      hlRef.current = null
      findOpenRef.current = false
      for (const d of findDecoRef.current) {
        try {
          d.dec.dispose()
        } catch {
          // ignore
        }
        try {
          d.marker.dispose()
        } catch {
          // ignore
        }
      }
      findDecoRef.current = []
      if (gutterRafRef.current !== null) {
        cancelAnimationFrame(gutterRafRef.current)
        gutterRafRef.current = null
      }
      if (flowPausedRef.current) {
        flowPausedRef.current = false
        window.coterm?.setSessionPaused?.(sessionId, false)
      }
      queueBytesRef.current = 0
      drainScheduledRef.current = false
      lineByNRef.current.clear()
      clearedRef.current = false
      term.dispose()
      termRef.current = null
      doFitRef.current = () => undefined
      sizedRef.current = false
      readyRef.current = false
      queueRef.current = []
    }
  }, [fontSize, rebuildGutter])

  useEffect(() => {
    if (!active) return
    const term = termRef.current
    if (term === null) return
    ;(window as unknown as { __cotermTerm?: Terminal }).__cotermTerm = term
    const raf = requestAnimationFrame(() => {
      doFitRef.current()
      if (term.rows > 0) term.refresh(0, term.rows - 1)
    })
    return () => cancelAnimationFrame(raf)
  }, [active, fontSize])

  /** 行索引只用于 gutter 的行号/时间戳映射，不参与屏幕绘制。 */
  const indexLines = useCallback(
    (batch: TranscriptLine[]): void => {
      const offset = lineOffsetRef.current
      const fresh = batch.filter((l) => offset + l.n > lastNRef.current)
      if (fresh.length === 0) return
      for (const raw of fresh) {
        const n = offset + raw.n
        const l = offset === 0 ? raw : { ...raw, n }
        lastNRef.current = n
        linesRef.current.push(l)
        lineByNRef.current.set(n, l)
      }
      if (linesRef.current.length > 100_000) {
        linesRef.current.splice(0, linesRef.current.length - 100_000)
        lineByNRef.current = new Map(linesRef.current.map((l) => [l.n, l]))
      }
      scheduleGutterRef.current()
    },
    [],
  )

  useEffect(() => {
    const term = termRef.current
    if (term === null) return
    // 同一 pane 重连（sessionId 变化）：保留现有终端内容，新会话输出追加在下方并继续行号
    const switched = prevSessionRef.current !== sessionId
    if (switched) {
      prevSessionRef.current = sessionId
      if (lastNRef.current > 0) lineOffsetRef.current = lastNRef.current
      lastSeqRef.current = 0
      readyRef.current = false
      queueRef.current = []
      queueBytesRef.current = 0
      drainScheduledRef.current = false
      flowPausedRef.current = false
      if (lastNRef.current > 0) term.write('\r\n\x1b[2m── 已重新连接 ──\x1b[0m\r\n')
    }
    // 屏幕 = 设备原始字节流（VT 解释），这是与真实终端一致的关键
    // 先订阅（并缓存），拿到重放快照后只补写快照，再放行实时块——避免尾部重复
    const pending: Array<{ chunk: Uint8Array; seq: number }> = []
    const offData = window.coterm?.onData(sessionId, (chunk, seq) => {
      if (!readyRef.current) {
        pending.push({ chunk, seq })
        return
      }
      if (seq <= lastSeqRef.current) return
      lastSeqRef.current = seq
      queueRef.current.push(chunk)
      queueBytesRef.current += chunk.length
      drainQueueRef.current()
    })
    void window.coterm?.replayRaw(sessionId).then((raw) => {
      lastSeqRef.current = raw?.seq ?? 0
      // 重放快照必须排在最前，且只写一次
      if (raw !== undefined && raw.data.length > 0) {
        queueRef.current.unshift(raw.data)
        queueBytesRef.current += raw.data.length
      }
      readyRef.current = true
      for (const item of pending) {
        if (item.seq <= lastSeqRef.current) continue
        lastSeqRef.current = item.seq
        queueRef.current.push(item.chunk)
        queueBytesRef.current += item.chunk.length
      }
      pending.length = 0
      drainQueueRef.current()
    })
    const offLines = window.coterm?.onLines(sessionId, (batch) => indexLines(batch as TranscriptLine[]))
    void window.coterm?.replayLines(sessionId).then((batch) => {
      if (batch !== undefined) indexLines(batch as TranscriptLine[])
    })
    return () => {
      offData?.()
      offLines?.()
    }
  }, [indexLines, sessionId])

  // 未完成的输入行：xterm 自己会回显设备字节流，这里不额外绘制
  useEffect(() => {
    ;(window as unknown as { __cotermWritten?: () => string }).__cotermWritten = () =>
      writtenRef.current.map((b) => b.toString(16).padStart(2, '0')).join(' ')
    return () => {
      delete (window as unknown as { __cotermWritten?: () => string }).__cotermWritten
    }
  }, [])

  /** 就绪后按序分片冲刷队列；队列超阈值时暂停远端读取（背压），排空后恢复。 */
  const drainQueueRef = useRef<() => void>(() => undefined)
  drainQueueRef.current = () => {
    const term = termRef.current
    if (term === null || !sizedRef.current || !readyRef.current) return
    const queue = queueRef.current
    const started = performance.now()
    let processed = 0
    while (queue.length > 0 && processed < 64 && performance.now() - started < 8) {
      const chunk = queue.shift() as Uint8Array
      queueBytesRef.current = Math.max(0, queueBytesRef.current - chunk.length)
      processed += 1
      // 原始字节直接交给 xterm：OSC/颜色/宽字符/多字节字符的正确处理是 VT 解释器的职责。
      // 不在字节流上做任何文本级改写（历史教训：改写会破坏 VT 状态机、并在 TCP
      // 分包切断多字节字符时造成解码错位，屏幕出现 · / 替换符等"异常回显"）。
      const clean = filterBytes(chunk)
      if (clean === null) continue
      for (let i = 0; i < clean.length; i++) writtenRef.current.push(clean[i] as number)
      if (writtenRef.current.length > 4096) writtenRef.current.splice(0, writtenRef.current.length - 4096)
      const wasAtBottom = term.buffer.active.viewportY >= term.buffer.active.baseY
      term.write(clean, () => {
        // 内容已解析完成：原本在底部就继续跟到底部，否则保持用户回看位置
        if (wasAtBottom) term.scrollToBottom()
        scheduleGutterRef.current()
      })
    }
    if (queueBytesRef.current > 512 * 1024) {
      if (!flowPausedRef.current) {
        flowPausedRef.current = true
        window.coterm?.setSessionPaused?.(sessionId, true)
      }
    } else if (flowPausedRef.current && queueBytesRef.current < 128 * 1024) {
      flowPausedRef.current = false
      window.coterm?.setSessionPaused?.(sessionId, false)
    }
    if (queue.length > 0) {
      if (!drainScheduledRef.current) {
        drainScheduledRef.current = true
        setTimeout(() => {
          drainScheduledRef.current = false
          drainQueueRef.current()
        }, 0)
      }
    } else if (flowPausedRef.current) {
      flowPausedRef.current = false
      window.coterm?.setSessionPaused?.(sessionId, false)
    }
  }

  // 供父组件（工具栏按钮）调用的滚动控制
  useEffect(() => {
    const api = {
      scrollToBottom: (): void => {
        const term = termRef.current
        if (term === null) return
        term.scrollToBottom()
        rebuildGutter()
      },
      scrollPages: (pages: number): void => {
        const term = termRef.current
        if (term === null) return
        term.scrollLines(pages * term.rows)
        rebuildGutter()
      },
    }
    ;(window as unknown as { __cotermScroll?: typeof api }).__cotermScroll = api
    return () => {
      delete (window as unknown as { __cotermScroll?: typeof api }).__cotermScroll
    }
  }, [rebuildGutter])

  const gutterWidth = 152
  const gutterRows = useMemo(() => gutter, [gutter])

  return (
    <div
      data-testid={active ? 'line-terminal' : undefined}
      onWheel={(e) => {
        const term = termRef.current
        if (term === null) return
        // 一次滚轮 = 3 行，和主流终端一致
        const lines = Math.sign(e.deltaY) * 3
        if (lines === 0) return
        e.preventDefault()
        term.scrollLines(lines)
        rebuildGutter()
      }}
      onKeyDown={(e) => {
        const term = termRef.current
        if (term === null) return
        if (e.shiftKey && e.key === 'PageUp') {
          e.preventDefault()
          term.scrollPages(-1)
          rebuildGutter()
        } else if (e.shiftKey && e.key === 'PageDown') {
          e.preventDefault()
          term.scrollPages(1)
          rebuildGutter()
        }
      }}
      style={{ display: 'flex', flex: 1, minWidth: 0, minHeight: 0, background: T.color.bg, position: 'relative' }}
    >
      <div
        ref={gutterRef}
        data-testid={active ? 'gutter' : undefined}
        aria-hidden="true"
        onWheel={(e) => {
          const term = termRef.current
          if (term === null) return
          term.scrollLines(Math.sign(e.deltaY) * 3)
        }}
        style={{
          width: gutterWidth,
          flex: `0 0 ${gutterWidth}px`,
          overflow: 'hidden',
          background: T.color.gutter,
          borderRight: `1px solid ${T.color.border}`,
          fontFamily: T.font.mono,
          fontSize: 12,
          lineHeight: `${rowHeight}px`,
          userSelect: 'none',
        }}
      >
        <div style={{ height: gutterTopH }} />
        {gutterRows.map((g) => (
          <div key={g.bufferY} data-testid={active ? 'gutter-cell' : undefined} data-gutter-n={g.n === null ? '' : String(g.n)} data-ai={g.ai ? '1' : ''} title={g.ai ? 'AI 下发的命令' : undefined} style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', paddingRight: 8, gap: 6, height: rowHeight }}>
            <span style={{ width: 76, flex: '0 0 76px', textAlign: 'right', fontWeight: g.ai ? 700 : 400, color: g.ai ? '#c678dd' : g.n === null ? T.color.textFaint : '#6d7987', fontVariantNumeric: 'tabular-nums', overflow: 'hidden' }}>{g.n ?? ''}</span>
            <span style={{ width: 56, flex: '0 0 56px', textAlign: 'right', color: T.color.textFaint, fontVariantNumeric: 'tabular-nums' }}>{g.t === null ? '' : new Date(g.t).toTimeString().slice(0, 8)}</span>
          </div>
        ))}
      </div>
      <div
        data-testid="scrollbar"
        onPointerDown={(e) => {
          const term = termRef.current
          if (term === null) return
          const track = e.currentTarget.getBoundingClientRect()
          const baseY = term.buffer.active.baseY
          if (baseY <= 0) return
          const isThumb = (e.target as HTMLElement).dataset['role'] === 'thumb'
          if (!isThumb) {
            const ratio = Math.max(0, Math.min(1, (e.clientY - track.top) / track.height))
            term.scrollToLine(Math.round(ratio * baseY))
            rebuildGutter()
            return
          }
          dragRef.current = { startY: e.clientY, startTop: scrollGeom.top, trackH: track.height, total: baseY }
          ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
          e.preventDefault()
        }}
        onPointerMove={(e) => {
          const d = dragRef.current
          const term = termRef.current
          if (d === null || term === null) return
          const baseY = term.buffer.active.baseY
          const track = e.currentTarget.getBoundingClientRect()
          // 拇指中心对应的比例 → 缓冲行
          const thumbCenter = d.startTop + scrollGeom.height / 2 + (e.clientY - d.startY)
          const usable = Math.max(1, track.height - scrollGeom.height)
          const ratio = Math.max(0, Math.min(1, (thumbCenter - scrollGeom.height / 2) / usable))
          term.scrollToLine(Math.round(ratio * baseY))
          rebuildGutter()
        }}
        onPointerUp={() => {
          dragRef.current = null
        }}
        style={{
          width: 10,
          flex: '0 0 10px',
          position: 'relative',
          background: 'transparent',
          cursor: scrollGeom.hasScroll ? 'pointer' : 'default',
        }}
      >
        {scrollGeom.hasScroll && (
          <div
            data-role="thumb"
            data-testid="scrollbar-thumb"
            style={{
              position: 'absolute',
              right: 2,
              width: 6,
              borderRadius: 3,
              top: scrollGeom.top,
              height: scrollGeom.height,
              background: '#3b4a5c',
              cursor: 'grab',
            }}
          />
        )}
        {findOpen && findOverview !== undefined && (
          <svg
            data-testid="find-ruler"
            width="10"
            height="100%"
            viewBox="0 0 10 100"
            preserveAspectRatio="none"
            style={{ position: 'absolute', left: 0, top: 0, width: 10, height: '100%', pointerEvents: 'none', zIndex: 1 }}
          >
            {findOverview.ticks.map((t, i) => (
              <rect key={i} x={1} y={t.y - 0.2} width={8} height={0.4} fill="#b08a3a" />
            ))}
            <rect data-testid="find-ruler-current" x={0} y={Math.max(0, findOverview.currentY - 0.7)} width={10} height={1.4} fill="#ffb020" />
          </svg>
        )}
      </div>
      <div
        ref={hostRef}
        data-testid={active ? 'screen' : undefined}
        data-cols={cols}
        style={{ flex: 1, minWidth: 0, minHeight: 0, overflow: 'hidden', position: 'relative', padding: 4 }}
      />
      {findOpen && (
        <div
          data-testid="find-bar"
          onMouseDown={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            top: 8,
            right: 20,
            zIndex: 50,
            display: 'flex',
            flexDirection: 'column',
            gap: 5,
            background: T.color.panelAlt,
            border: `1px solid ${T.color.border}`,
            borderRadius: T.radius.sm,
            padding: '6px 8px',
            boxShadow: '0 6px 18px rgba(0,0,0,0.5)',
            minWidth: 380,
            maxWidth: 540,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <input
              ref={findInputRef}
              data-testid="find-input"
              value={findQuery}
              onChange={(e) => {
                setFindQuery(e.target.value)
                runFind(e.target.value)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation()
                  closeFind()
                } else if (e.key === 'Enter') {
                  e.preventDefault()
                  e.stopPropagation()
                  stepFind(e.shiftKey ? -1 : 1)
                }
              }}
              placeholder="在当前缓冲区中查找…"
              style={{ width: 220, background: T.color.bg, color: T.color.text, border: `1px solid ${T.color.border}`, borderRadius: T.radius.sm, padding: '3px 7px', fontSize: T.font.size.xs }}
            />
            <span data-testid="find-count" style={{ fontSize: T.font.size.xs, color: T.color.textDim, minWidth: 78, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
              {findInfo}
            </span>
            <button type="button" data-testid="find-prev" title="上一个匹配（Shift+Enter）" onClick={() => stepFind(-1)} style={{ border: `1px solid ${T.color.border}`, borderRadius: 4, background: 'transparent', color: T.color.textDim, cursor: 'pointer', fontSize: 12, width: 24, height: 24 }}>
              ↑
            </button>
            <button type="button" data-testid="find-next" title="下一个匹配（Enter）" onClick={() => stepFind(1)} style={{ border: `1px solid ${T.color.border}`, borderRadius: 4, background: 'transparent', color: T.color.textDim, cursor: 'pointer', fontSize: 12, width: 24, height: 24 }}>
              ↓
            </button>
            <button type="button" data-testid="find-close" title="关闭（Esc）" onClick={closeFind} style={{ border: 'none', background: 'transparent', color: T.color.textFaint, cursor: 'pointer', fontSize: 15, width: 24, height: 24 }}>
              ×
            </button>
          </div>
          {findPreview !== '' && (
            <div
              data-testid="find-preview"
              title={findPreview}
              style={{ fontFamily: T.font.mono, fontSize: T.font.size.xs, color: T.color.textDim, background: T.color.bg, border: `1px solid ${T.color.border}`, borderRadius: 4, padding: '2px 6px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
            >
              {findPreview}
            </div>
          )}
          <div data-testid="find-legend" style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 10, color: T.color.textFaint }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <span style={{ width: 10, height: 8, background: '#c98a1b', display: 'inline-block', borderRadius: 2 }} />
              当前匹配
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <span style={{ width: 10, height: 8, background: '#4a3b16', display: 'inline-block', borderRadius: 2 }} />
              其它匹配
            </span>
            <span style={{ marginLeft: 'auto' }}>右侧滚动条显示匹配分布</span>
          </div>
        </div>
      )}
    </div>
  )
}
