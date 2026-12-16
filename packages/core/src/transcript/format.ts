import type { HighlightSpan, TranscriptLine } from './types.js'

const RESET = '\x1b[0m'

/**
 * 把一行（含高亮区段）渲染成带 ANSI 颜色的字符串。
 *
 * 为什么要在这里做：屏幕改成"行模型"驱动后，高亮必须在**写屏那一刻**就有颜色，
 * 而不是写完之后再补 decoration——后者既不实时，还依赖 xterm 的 proposed API。
 */
export function formatLine(line: Pick<TranscriptLine, 'text' | 'spans'>): string {
  const { text, spans } = line
  if (spans === undefined || spans.length === 0) return text

  const ordered = [...spans].sort((a, b) => a.start - b.start)
  let out = ''
  let cursor = 0
  for (const span of ordered) {
    const start = Math.max(cursor, Math.min(span.start, text.length))
    const end = Math.max(start, Math.min(span.end, text.length))
    if (start > cursor) out += text.slice(cursor, start)
    if (end > start) {
      const open = sgr(span.style)
      out += open === '' ? text.slice(start, end) : `${open}${text.slice(start, end)}${RESET}`
    }
    cursor = Math.max(cursor, end)
  }
  if (cursor < text.length) out += text.slice(cursor)
  return out
}

function sgr(style: HighlightSpan['style']): string {
  const parts: string[] = []
  if (style.bold === true) parts.push('1')
  if (style.fg !== undefined) {
    const rgb = toRgb(style.fg)
    if (rgb !== undefined) parts.push(`38;2;${rgb[0]};${rgb[1]};${rgb[2]}`)
  }
  if (style.bg !== undefined) {
    const rgb = toRgb(style.bg)
    if (rgb !== undefined) parts.push(`48;2;${rgb[0]};${rgb[1]};${rgb[2]}`)
  }
  return parts.length === 0 ? '' : `\x1b[${parts.join(';')}m`
}

/** `#RRGGBB` / `#RGB` → [r,g,b]；非法值返回 undefined（宁可不染色）。 */
export function toRgb(color: string): [number, number, number] | undefined {
  const hex = color.trim().replace(/^#/, '')
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    const [r, g, b] = hex.split('')
    return [parseInt(`${r}${r}`, 16), parseInt(`${g}${g}`, 16), parseInt(`${b}${b}`, 16)]
  }
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)]
  }
  return undefined
}

/** 清行并把光标移到行首（重绘"当前输入行"用）。 */
export const CLEAR_LINE = '\r\x1b[2K'
