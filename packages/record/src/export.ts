import type { TranscriptLine } from '@coterm/core/transcript/types'

export interface ExportLine {
  n: number
  t: number
  kind: string
  text: string
  wrapped?: boolean
}

/** 导出为 JSONL（分析用，一行一条）。 */
export function toJsonl(lines: ExportLine[]): string {
  return `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`
}

/** 导出为 CSV（Excel 可直接打开，字段做最小转义）。 */
export function toCsv(lines: ExportLine[]): string {
  const esc = (v: string): string => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  const header = 'line,time,kind,text'
  const rows = lines.map((l) => [String(l.n), new Date(l.t).toISOString(), l.kind, esc(JSON.stringify(l.text))].join(','))
  return `${[header, ...rows].join('\n')}\n`
}

/** 导出为 Markdown（人读/贴报告）。 */
export function toMarkdown(lines: ExportLine[], title: string): string {
  const body = lines.map((l) => `| ${l.n} | ${new Date(l.t).toISOString()} | ${l.kind} | ${l.text.replace(/\|/g, '\\|')} |`).join('\n')
  return `# ${title}\n\n| 行 | 时间 | 类型 | 内容 |\n|---|---|---|---|\n${body}\n`
}

export function toExportLines(lines: TranscriptLine[]): ExportLine[] {
  return lines.map((l) => ({ n: l.n, t: l.t, kind: l.kind, text: l.text, ...(l.wrapped ? { wrapped: true } : {}) }))
}
