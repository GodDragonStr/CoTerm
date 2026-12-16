import type { HighlightRule } from './protocol.js'

/** Tabby highlight 插件的关键词结构（只声明用到的字段）。 */
export interface TabbyKeyword {
  text: string
  enabled?: boolean
  isRegExp?: boolean
  isCaseSensitive?: boolean
  foreground?: boolean
  foregroundColor?: string
  background?: boolean
  backgroundColor?: string
  bold?: boolean
  dim?: boolean
  remark?: string
}

export interface TabbyConfig {
  name?: string
  keywords: TabbyKeyword[]
}

export interface ImportedRules {
  name: string
  rules: HighlightRule[]
  /** 被跳过的条目（disabled / 空文本），便于导入时给出可读反馈。 */
  skipped: number
}

/**
 * 把 Tabby 的高亮配置转成本项目的规则（spec 需求 3：规则可迁移，不把用户绑死在某个客户端）。
 *
 * 约定：
 * - `enabled === false` 跳过（Tabby 里关掉的规则，导入后也应关着）
 * - `isRegExp === false` 的按字面量转义，避免被当正则
 * - `isCaseSensitive === false` → 正则加 `i` 标志
 * - `background: false` 时忽略 backgroundColor（Tabby 用 background 开关）
 */
export function importTabbyConfig(config: TabbyConfig): ImportedRules {
  const rules: HighlightRule[] = []
  let skipped = 0

  for (const keyword of config.keywords ?? []) {
    if (keyword.enabled === false || typeof keyword.text !== 'string' || keyword.text.trim() === '') {
      skipped += 1
      continue
    }

    const pattern = keyword.isRegExp === false ? escapeRegex(keyword.text) : keyword.text
    const flags = keyword.isCaseSensitive === false ? 'i' : ''

    const style: HighlightRule['style'] = {}
    if (keyword.foreground !== false && typeof keyword.foregroundColor === 'string') style.fg = keyword.foregroundColor
    if (keyword.background === true && typeof keyword.backgroundColor === 'string') style.bg = keyword.backgroundColor
    if (keyword.bold === true) style.bold = true

    // 校验正则：坏规则不该让整份配置导入失败，但也不能静默丢掉
    try {
      new RegExp(pattern, flags)
    } catch {
      skipped += 1
      continue
    }

    rules.push({ pattern, ...(flags === '' ? {} : { flags }), style })
  }

  return { name: config.name ?? 'imported', rules, skipped }
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
