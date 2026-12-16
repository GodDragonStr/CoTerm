import { describe, expect, it } from 'vitest'
import { filterBytes } from './bytes.js'

/**
 * 回显链路唯一的字节清洗：只剔除 NUL(0x00) 与 IAC 残留(0xFF)。
 * 必须锁住"不该删的内容"（VT 控制序列、多字节字符），否则屏幕会出现
 * 颜色/清屏失效、中文被截断等"异常回显"。见 terminal-review.md 不变量 4。
 */
describe('filterBytes（字节层最小清洗）', () => {
  it('无需清洗时零拷贝返回原引用（性能）', () => {
    const chunk = Uint8Array.from([0x61, 0x62, 0x63]) // abc
    expect(filterBytes(chunk)).toBe(chunk)
  })

  it('保留所有 VT 控制字节与多字节字符', () => {
    const vt = Uint8Array.from([
      0x07, // BEL（OSC 终止符，绝不能删）
      0x1b, 0x5d, 0x30, 0x3b, 0x74, 0x07, // OSC 标题 ESC ] 0 ; t BEL
      0x0d, 0x0a, // CRLF
      0x1b, 0x5b, 0x33, 0x31, 0x6d, // SGR 颜色 ESC[31m
      0xe4, 0xb8, 0xad, // 「中」的 UTF-8 字节
      0xe2, 0x94, 0x8c, // 「┌」框线 UTF-8
    ])
    const out = filterBytes(vt)
    expect(out).not.toBeNull()
    expect([...(out as Uint8Array)]).toEqual([...vt])
  })

  it('剔除 NUL 与 0xFF（IAC 残留），保留其两侧数据', () => {
    const chunk = Uint8Array.from([0x61, 0x00, 0x62, 0xff, 0x63]) // a \0 b IAC c
    const out = filterBytes(chunk)
    expect([...(out as Uint8Array)]).toEqual([0x61, 0x62, 0x63])
  })

  it('整块都是 NUL/0xFF 时返回 null（无内容可写）', () => {
    expect(filterBytes(Uint8Array.from([0x00, 0xff, 0x00]))).toBeNull()
  })
})
