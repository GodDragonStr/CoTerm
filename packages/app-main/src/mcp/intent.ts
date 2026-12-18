/** 操作意图最大长度（按 Unicode 字符计）；超出自动截断，保证 Agent 能敏捷操作且 UI 简洁。 */
export const MAX_INTENT_LENGTH = 40

const LABEL_PREFIX = /^(?:操作意图|意图|intent)\s*[:：]\s*/i

/** 归一化 Agent 自报的意图：压缩空白、去掉“意图：”前缀、超长截断；空串视为未提供。 */
export function normalizeIntent(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined
  let text = raw.replace(/\s+/g, ' ').trim()
  if (text === '') return undefined
  text = text.replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g, '$1')
  text = text.replace(LABEL_PREFIX, '').trim()
  if (text === '') return undefined
  const chars = Array.from(text)
  if (chars.length <= MAX_INTENT_LENGTH) return text
  return `${chars.slice(0, MAX_INTENT_LENGTH - 1).join('').trimEnd()}…`
}

/** 取 Agent 意图；缺省/非法时回退到按操作生成的精简描述，保证每条活动都有意图。 */
export function resolveIntent(raw: string | undefined, fallback: string): string {
  return normalizeIntent(raw) ?? normalizeIntent(fallback) ?? '终端操作'
}
