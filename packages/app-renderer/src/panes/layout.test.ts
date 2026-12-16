import { describe, expect, it } from 'vitest'
import { displayWidth, rowsForLine } from './layout.js'

describe('折行计算', () => {
  it('ASCII 按列宽折行，CJK 按两列计', () => {
    expect(rowsForLine('a'.repeat(80), 80)).toBe(1)
    expect(rowsForLine('a'.repeat(81), 80)).toBe(2)
    expect(displayWidth('配置')).toBe(4)
    expect(rowsForLine('配'.repeat(41), 80)).toBe(2)
  })
})
