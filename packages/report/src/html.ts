import type { TranscriptLine } from '@coterm/core/transcript/types'

export interface ReportSection {
  title: string
  lines: TranscriptLine[]
}

export interface ReportSpec {
  title: string
  generatedAt?: number
  sections: ReportSection[]
  /** 页脚水印，如设备名/操作人。 */
  footer?: string
}

const DEFAULT_FG = '#d6dde6'
const DEFAULT_BG = '#101418'

/**
 * 把会话渲染成自包含 HTML（无外部资源，便于离屏截图与打印）。
 *
 * 关键：直接复用 transcript 里的 spans 着色，屏幕上看到的重点在报告里仍然突出。
 */
export function renderReportHtml(spec: ReportSpec): string {
  const generated = new Date(spec.generatedAt ?? Date.now()).toISOString().replace('T', ' ').slice(0, 19)
  const sections = spec.sections
    .map(
      (section) => `<section>
  <h2>${escapeHtml(section.title)}<span class="count">${section.lines.length} 行</span></h2>
  <pre>${section.lines.map(renderLine).join('\n')}</pre>
</section>`,
    )
    .join('\n')

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(spec.title)}</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; padding: 24px; background: ${DEFAULT_BG}; color: ${DEFAULT_FG};
         font-family: "Noto Sans CJK SC", "Source Han Sans", system-ui, sans-serif; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .meta { color: #7b8794; font-size: 12px; margin-bottom: 18px; }
  section { margin-bottom: 22px; border: 1px solid #1d242c; border-radius: 6px; overflow: hidden; }
  h2 { font-size: 13px; margin: 0; padding: 8px 12px; background: #0b0f13; color: #a6b0bd;
       border-bottom: 1px solid #1d242c; display: flex; justify-content: space-between; }
  .count { color: #5a6470; font-weight: normal; }
  pre { margin: 0; padding: 12px; font-family: "DejaVu Sans Mono", ui-monospace, monospace;
        font-size: 12px; line-height: 1.5; white-space: pre-wrap; word-break: break-all; }
  .ln { color: #4c5661; user-select: none; }
  footer { margin-top: 16px; color: #5a6470; font-size: 11px; }
</style></head>
<body>
  <h1>${escapeHtml(spec.title)}</h1>
  <div class="meta">生成时间 ${generated}</div>
  ${sections}
  ${spec.footer === undefined ? '' : `<footer>${escapeHtml(spec.footer)}</footer>`}
</body></html>`
}

function renderLine(line: TranscriptLine): string {
  const text = line.text
  const prefix = `<span class="ln">${String(line.n).padStart(5, ' ')}</span> `
  if (line.spans === undefined || line.spans.length === 0) return `${prefix}${escapeHtml(text)}`

  const spans = [...line.spans].sort((a, b) => a.start - b.start)
  let out = ''
  let cursor = 0
  for (const span of spans) {
    const start = Math.max(cursor, Math.min(span.start, text.length))
    const end = Math.max(start, Math.min(span.end, text.length))
    if (start > cursor) out += escapeHtml(text.slice(cursor, start))
    const style = [
      span.style.fg === undefined ? '' : `color:${span.style.fg}`,
      span.style.bg === undefined ? '' : `background:${span.style.bg}`,
      span.style.bold === true ? 'font-weight:700' : '',
    ]
      .filter((v) => v !== '')
      .join(';')
    out += `<span${style === '' ? '' : ` style="${style}"`}>${escapeHtml(text.slice(start, end))}</span>`
    cursor = end
  }
  if (cursor < text.length) out += escapeHtml(text.slice(cursor))
  return `${prefix}${out}`
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch)
}
