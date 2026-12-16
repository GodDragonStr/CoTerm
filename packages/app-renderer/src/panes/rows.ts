import type { HighlightSpan, TranscriptLine } from '@coterm/core/transcript/types'
import { charWidth } from './layout.js'

export interface RowSpan {
  /** 该行文本内的起始字符下标（相对本屏幕行）。 */
  start: number
  end: number
  style: HighlightSpan['style']
}

export interface ScreenRow {
  /** 逻辑行号；折行续行为 null（灰空槽）。 */
  n: number | null
  /** 到达时间戳（续行保留，便于对齐取证）。 */
  t: number | null
  /** 本屏幕行要显示的文本片段。 */
  text: string
  /** 高亮区段（已按屏幕行切片）。 */
  spans: RowSpan[]
  /** 是否是该逻辑行的第一段。 */
  first: boolean
  /** 逻辑行内的段序号。 */
  segment: number
}

/**
 * 把逻辑行切成屏幕行（按列宽折行，CJK 双宽），并把高亮 span 同步切片。
 *
 * 为什么要在纯函数里做：屏幕、行号、时间戳、高亮都从这一份 `ScreenRow[]` 渲染，
 * 结构上就不可能出现"行号与文字错位"（用户反馈的刷页/偏移问题）。
 */
export function buildScreenRows(lines: TranscriptLine[], cols: number): ScreenRow[] {
  const out: ScreenRow[] = []
  const width = Math.max(1, cols)

  for (const line of lines) {
    const segments = splitByWidth(line.text, width)
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i] as { text: string; start: number; end: number }
      out.push({
        n: i === 0 ? line.n : null,
        t: line.t,
        text: seg.text,
        spans: sliceSpans(line.spans ?? [], seg.start, seg.end),
        first: i === 0,
        segment: i,
      })
    }
  }
  return out
}

function splitByWidth(text: string, cols: number): Array<{ text: string; start: number; end: number }> {
  if (text === '') return [{ text: '', start: 0, end: 0 }]
  const out: Array<{ text: string; start: number; end: number }> = []
  let start = 0
  let used = 0
  let i = 0
  for (const ch of text) {
    const w = charWidth(ch)
    if (used + w > cols && i > start) {
      out.push({ text: text.slice(start, i), start, end: i })
      start = i
      used = 0
    }
    used += w
    i += ch.length
  }
  if (start < text.length || out.length === 0) out.push({ text: text.slice(start), start, end: text.length })
  return out
}

/**
 * 把整行 span 裁到 [from,to) 区间，并换算成相对下标。
 * 重叠 span 按游标夹紧（先到先得）：否则渲染层会把同一段文字画两遍。
 */
export function sliceSpans(spans: HighlightSpan[], from: number, to: number): RowSpan[] {
  const out: RowSpan[] = []
  let cursor = from
  for (const span of [...spans].sort((a, b) => a.start - b.start || b.end - a.end)) {
    const start = Math.max(span.start, cursor)
    const end = Math.min(Math.max(end0(span, start), start), to)
    if (end <= start) continue
    out.push({ start: start - from, end: end - from, style: span.style })
    cursor = end
  }
  return out
}

function end0(span: HighlightSpan, start: number): number {
  return Math.max(span.end, start)
}
