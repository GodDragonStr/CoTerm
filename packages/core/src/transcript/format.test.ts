import { describe, expect, it } from 'vitest'
import { CLEAR_LINE, formatLine, toRgb } from './format.js'

describe('formatLine', () => {
  it('无高亮时原样返回（不引入冗余转义）', () => {
    expect(formatLine({ text: 'display version' })).toBe('display version')
  })
  it('高亮区段用真彩色 SGR 包裹，其余原样', () => {
    const out = formatLine({
      text: '%Error 140303',
      spans: [{ start: 0, end: 6, style: { fg: '#FF5555', bold: true } }],
    })
    expect(out).toBe('\x1b[1;38;2;255;85;85m%Error\x1b[0m 140303')
  })
  it('重叠区段不会重复输出文本', () => {
    const out = formatLine({
      text: 'abcdef',
      spans: [
        { start: 0, end: 3, style: { fg: '#111111' } },
        { start: 2, end: 5, style: { fg: '#222222' } },
      ],
    })
    // eslint-disable-next-line no-control-regex -- 断言需要剥离 SGR 转义
    expect(out.replace(/\x1b\[[0-9;]*m/g, '')).toBe('abcdef')
  })
  it('非法颜色被忽略，不产出坏 SGR', () => {
    const out = formatLine({ text: 'x', spans: [{ start: 0, end: 1, style: { fg: 'not-a-color' } }] })
    expect(out).toBe('x')
    expect(out).not.toContain('\x1b[')
  })
  it('CLEAR_LINE 是回车 + 清行', () => {
    expect(CLEAR_LINE).toBe('\r\x1b[2K')
  })
})

describe('toRgb', () => {
  it('支持 #RRGGBB 与 #RGB', () => {
    expect(toRgb('#FF5555')).toEqual([255, 85, 85])
    expect(toRgb('#F55')).toEqual([255, 85, 85])
  })
})
