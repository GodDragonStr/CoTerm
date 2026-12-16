import type { HighlightRule } from '@coterm/plugin-sdk'
import type { HighlightSpan, TranscriptLine } from '@coterm/core/transcript/types'

const MAX_SPANS_PER_LINE = 32
const MAX_PATTERN_LENGTH = 500

export interface CompiledRules {
  highlight(line: Pick<TranscriptLine, 'text' | 'kind'>): HighlightSpan[]
  readonly ruleCount: number
}

/**
 * 规则引擎（快速路径）：正则在宿主本地编译并匹配，**零 RPC 往返**。
 *
 * 为什么必须这样：路由器满屏日志上千行/秒，若每行都发给插件进程再等回包，
 * 光进程往返就把终端拖垮（spec §11.3）。
 */
export function compileRules(rules: HighlightRule[]): CompiledRules {
  const compiled: Array<{ re: RegExp; style: HighlightRule['style']; kinds?: string[] }> = []
  for (const rule of rules) {
    if (typeof rule.pattern !== 'string' || rule.pattern.length === 0 || rule.pattern.length > MAX_PATTERN_LENGTH) continue
    try {
      const flags = `${(rule.flags ?? '').replace(/[gy]/g, '')}g`
      compiled.push({ re: new RegExp(rule.pattern, flags), style: rule.style, ...(rule.kinds === undefined ? {} : { kinds: rule.kinds }) })
    } catch {
      // 非法正则只跳过这一条，不能让整个高亮插件失效
    }
  }

  return {
    ruleCount: compiled.length,
    highlight(line) {
      // 先收集全部命中，再按起点排序、重叠去重（先到先得）。
      // 否则同一文本命中多条规则（如 "rp2#" 同时命中提示符与 rp\d+ 规则）时，
      // 渲染层会把同一段文字画两遍——用户看到的"提示符重复"就是这个。
      const raw: HighlightSpan[] = []
      for (const rule of compiled) {
        if (rule.kinds !== undefined && !rule.kinds.includes(line.kind)) continue
        rule.re.lastIndex = 0
        let match = rule.re.exec(line.text)
        while (match !== null) {
          if (match[0].length > 0) {
            raw.push({ start: match.index, end: match.index + match[0].length, style: rule.style })
            if (raw.length >= MAX_SPANS_PER_LINE * 2) break
          }
          if (match[0].length === 0) rule.re.lastIndex += 1
          match = rule.re.exec(line.text)
        }
        if (raw.length >= MAX_SPANS_PER_LINE * 2) break
      }
      raw.sort((a, b) => a.start - b.start || b.end - a.end)
      const spans: HighlightSpan[] = []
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
