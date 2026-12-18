import { describe, expect, it } from 'vitest'
import { MAX_INTENT_LENGTH, normalizeIntent, resolveIntent } from './intent.js'

describe('MCP 操作意图归一化', () => {
  it('压缩空白并去除“意图：”前缀', () => {
    expect(normalizeIntent('  意图： 查看\n 接口状态  ')).toBe('查看接口状态')
    expect(normalizeIntent('Intent: check interface')).toBe('check interface')
  })

  it('空值与空白视为未提供', () => {
    expect(normalizeIntent(undefined)).toBeUndefined()
    expect(normalizeIntent('   \n ')).toBeUndefined()
    expect(normalizeIntent('意图：')).toBeUndefined()
  })

  it('超长意图按字符截断并追加省略号', () => {
    const long = '检查核心交换机接口状态并确认对端邻居收敛情况与路由表变化是否正常以及是否有丢包告警'
    const normalized = normalizeIntent(long)
    expect(normalized).toBeDefined()
    expect(Array.from(normalized!)).toHaveLength(MAX_INTENT_LENGTH)
    expect(normalized!.endsWith('…')).toBe(true)
  })

  it('未提供时使用操作回退描述', () => {
    expect(resolveIntent(undefined, '执行终端命令')).toBe('执行终端命令')
    expect(resolveIntent('  ', '执行终端命令')).toBe('执行终端命令')
    expect(resolveIntent('查看版本', '执行终端命令')).toBe('查看版本')
  })
})
