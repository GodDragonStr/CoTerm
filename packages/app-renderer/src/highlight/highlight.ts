import type { IDecoration, IMarker, Terminal } from '@xterm/xterm'

export interface HighlightStyleDto {
  fg?: string
  bg?: string
  bold?: boolean
  underline?: boolean
}

export interface HighlightRuleDto {
  pattern: string
  flags?: string
  style: HighlightStyleDto
  kinds?: string[]
  remark?: string
}

export interface HighlightSegment {
  start: number
  end: number
  fg?: string
  bg?: string
}

export interface CompiledMatcher {
  readonly count: number
  match(text: string, kind?: string): HighlightSegment[]
}

const MAX_SPANS_PER_LINE = 32

/** 与宿主 `plugin-host/rules.ts` 相同的重叠去重策略；渲染层本地编译（零 IPC 延迟）。 */
export function compileMatcher(rules: HighlightRuleDto[]): CompiledMatcher {
  const compiled: Array<{ re: RegExp; fg?: string; bg?: string; kinds?: string[] }> = []
  for (const rule of rules) {
    if (typeof rule.pattern !== 'string' || rule.pattern.length === 0 || rule.pattern.length > 500) continue
    try {
      const flags = `${(rule.flags ?? '').replace(/[gy]/g, '')}g`
      compiled.push({
        re: new RegExp(rule.pattern, flags),
        ...(rule.style?.fg === undefined ? {} : { fg: rule.style.fg }),
        ...(rule.style?.bg === undefined ? {} : { bg: rule.style.bg }),
        ...(rule.kinds === undefined ? {} : { kinds: rule.kinds }),
      })
    } catch {
      // 非法正则只跳过该规则
    }
  }
  return {
    count: compiled.length,
    match(text: string, kind?: string): HighlightSegment[] {
      const raw: HighlightSegment[] = []
      for (const rule of compiled) {
        if (rule.kinds !== undefined && kind !== undefined && !rule.kinds.includes(kind)) continue
        rule.re.lastIndex = 0
        let m = rule.re.exec(text)
        while (m !== null) {
          if (m[0].length > 0) {
            raw.push({
              start: m.index,
              end: m.index + m[0].length,
              ...(rule.fg === undefined ? {} : { fg: rule.fg }),
              ...(rule.bg === undefined ? {} : { bg: rule.bg }),
            })
            if (raw.length >= MAX_SPANS_PER_LINE * 2) break
          }
          if (m[0].length === 0) rule.re.lastIndex += 1
          m = rule.re.exec(text)
        }
        if (raw.length >= MAX_SPANS_PER_LINE * 2) break
      }
      raw.sort((a, b) => a.start - b.start || b.end - a.end)
      const spans: HighlightSegment[] = []
      let cursor = 0
      for (const span of raw) {
        if (spans.length >= MAX_SPANS_PER_LINE) break
        const start = Math.max(span.start, cursor)
        const end = Math.max(start, span.end)
        if (end <= start) continue
        spans.push({ ...span, start, end })
        cursor = end
      }
      return spans
    },
  }
}

let currentMatcher: CompiledMatcher = compileMatcher([])
const listeners = new Set<() => void>()
let initialized = false

export function getHighlightMatcher(): CompiledMatcher {
  return currentMatcher
}

export function setHighlightRules(rules: HighlightRuleDto[]): void {
  currentMatcher = compileMatcher(rules)
  for (const cb of listeners) cb()
}

export function subscribeHighlightRules(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

export async function refreshHighlightRules(): Promise<void> {
  try {
    const raw = (await window.coterm?.highlightRules?.()) as HighlightRuleDto[] | undefined
    setHighlightRules(Array.isArray(raw) ? raw : [])
  } catch {
    setHighlightRules([])
  }
}

/** 启动时拉取规则，并在插件变更 / 窗口重新聚焦时刷新（全局只初始化一次）。 */
export function initHighlightRules(): void {
  if (initialized) return
  initialized = true
  void refreshHighlightRules()
  window.coterm?.onPluginsChanged?.(() => {
    void refreshHighlightRules()
  })
  window.addEventListener('focus', () => {
    void refreshHighlightRules()
  })
}

function normalizeHex(c: string | undefined): string | undefined {
  if (c === undefined) return undefined
  const s = c.trim()
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s
  if (/^#[0-9a-fA-F]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`
  return undefined
}

export interface XtermHighlightController {
  /** 基于 xterm 实际缓冲区可见行同步高亮（可高频调用；仅变更行会重建）。 */
  sync(): void
  /** 规则变化/尺寸变化时清空缓存与装饰。 */
  invalidate(): void
  dispose(): void
}

interface DecRecord {
  marker: IMarker
  decs: IDecoration[]
  sig: string
}

/**
 * xterm 高亮控制器：直接匹配终端当前缓冲区文本（不再依赖 transcript 行号映射），
 * 装饰挂在 marker 上随滚动/新行自动移动，仅可见行变更时重建，刷屏时也稳定低延迟。
 */
export function createXtermHighlightController(term: Terminal): XtermHighlightController {
  let records: DecRecord[] = []
  const cache = new Map<string, HighlightSegment[]>()
  let lastCols = -1
  let disposed = false

  const disposeRec = (rec: DecRecord): void => {
    for (const d of rec.decs) {
      try {
        d.dispose()
      } catch {
        // ignore
      }
    }
    try {
      rec.marker.dispose()
    } catch {
      // ignore
    }
  }
  const clearAll = (): void => {
    for (const r of records) disposeRec(r)
    records = []
  }
  const sigOf = (segs: HighlightSegment[]): string => segs.map((s) => `${s.start}:${s.end}:${s.fg ?? ''}:${s.bg ?? ''}`).join('|')
  const matchCached = (text: string): HighlightSegment[] => {
    const hit = cache.get(text)
    if (hit !== undefined) return hit
    const segs = currentMatcher.match(text)
    if (cache.size > 4000) cache.clear()
    cache.set(text, segs)
    return segs
  }

  const sync = (): void => {
    if (disposed) return
    const buffer = term.buffer.active
    if (buffer.type === 'alternate') {
      if (records.length > 0 || lastCols !== -1) {
        clearAll()
        lastCols = -1
      }
      return
    }
    if (term.cols !== lastCols) {
      clearAll()
      cache.clear()
      lastCols = term.cols
    }
    if (currentMatcher.count === 0) {
      if (records.length > 0) clearAll()
      return
    }
    const top = buffer.viewportY
    const height = term.rows
    const low = top - 200
    const high = top + height + 200
    const live: DecRecord[] = []
    const lineMap = new Map<number, DecRecord>()
    for (const rec of records) {
      const line = rec.marker.line
      if (line < 0) {
        disposeRec(rec)
        continue
      }
      if (line < low || line > high) {
        disposeRec(rec)
        continue
      }
      live.push(rec)
      lineMap.set(line, rec)
    }
    const end = Math.min(buffer.length, top + height)
    for (let y = top; y < end; y++) {
      const bl = buffer.getLine(y)
      if (bl === undefined) continue
      const text = bl.translateToString(true)
      const segs = text.trim() === '' ? [] : matchCached(text)
      const sig = sigOf(segs)
      const existing = lineMap.get(y)
      if (existing !== undefined && existing.sig === sig) continue
      if (existing !== undefined) {
        disposeRec(existing)
        const idx = live.indexOf(existing)
        if (idx >= 0) live.splice(idx, 1)
        lineMap.delete(y)
      }
      if (segs.length === 0) continue
      let marker: IMarker | undefined
      try {
        marker = term.registerMarker(y - (buffer.baseY + buffer.cursorY))
      } catch {
        continue
      }
      if (marker === undefined) continue
      const decs: IDecoration[] = []
      for (const seg of segs) {
        const fg = normalizeHex(seg.fg)
        const bg = normalizeHex(seg.bg)
        if (fg === undefined && bg === undefined) continue
        try {
          const dec = term.registerDecoration({
            marker,
            x: seg.start,
            width: seg.end - seg.start,
            ...(fg === undefined ? {} : { foregroundColor: fg }),
            ...(bg === undefined ? {} : { backgroundColor: bg }),
            layer: 'top',
          })
          if (dec !== undefined) decs.push(dec)
        } catch {
          // ignore unsupported decoration
        }
      }
      if (decs.length === 0) {
        marker.dispose()
        continue
      }
      const rec: DecRecord = { marker, decs, sig }
      live.push(rec)
      lineMap.set(y, rec)
    }
    records = live
  }

  const invalidate = (): void => {
    cache.clear()
    clearAll()
    lastCols = -1
  }
  const dispose = (): void => {
    if (disposed) return
    disposed = true
    clearAll()
    cache.clear()
  }
  return { sync, invalidate, dispose }
}
