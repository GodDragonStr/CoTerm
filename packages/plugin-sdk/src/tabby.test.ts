import { describe, expect, it } from 'vitest'
import { importTabbyConfig } from './tabby.js'

describe('Tabby 高亮配置导入', () => {
  it('正则规则与颜色被保留，关闭的条目被跳过', () => {
    const { rules, skipped } = importTabbyConfig({
      name: 'demo',
      keywords: [
        { text: '\\bDOWN\\b', enabled: true, isRegExp: true, foreground: true, foregroundColor: '#F00', bold: true },
        { text: 'ignored', enabled: false, isRegExp: true },
        { text: '   ', enabled: true, isRegExp: true },
      ],
    })
    expect(rules).toHaveLength(1)
    expect(skipped).toBe(2)
    expect(rules[0]).toMatchObject({ pattern: '\\bDOWN\\b', style: { fg: '#F00', bold: true } })
  })

  it('isCaseSensitive=false 转成 i 标志', () => {
    const { rules } = importTabbyConfig({ keywords: [{ text: 'error', isRegExp: true, isCaseSensitive: false }] })
    expect(rules[0]?.flags).toBe('i')
  })

  it('非正则条目按字面量转义', () => {
    const { rules } = importTabbyConfig({ keywords: [{ text: 'a.b(c)', isRegExp: false }] })
    expect(rules[0]?.pattern).toBe('a\\.b\\(c\\)')
  })

  it('background=false 时忽略背景色', () => {
    const { rules } = importTabbyConfig({
      keywords: [{ text: 'x', isRegExp: true, background: false, backgroundColor: '#000', foregroundColor: '#fff' }],
    })
    expect(rules[0]?.style.bg).toBeUndefined()
    expect(rules[0]?.style.fg).toBe('#fff')
  })

  it('坏正则被跳过而不是让整份配置失败', () => {
    const { rules, skipped } = importTabbyConfig({
      keywords: [
        { text: '([', isRegExp: true },
        { text: 'ok', isRegExp: true },
      ],
    })
    expect(rules.map((r) => r.pattern)).toEqual(['ok'])
    expect(skipped).toBe(1)
  })
})
