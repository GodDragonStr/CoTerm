import { describe, expect, it } from 'vitest'
import { createByteTranscoder } from './transcode.js'

const toStr = (u: Uint8Array): string => Buffer.from(u).toString('utf8')
const eq = (u: Uint8Array, b: Uint8Array): boolean => Buffer.from(u).equals(Buffer.from(b))

describe('GBK → UTF-8 增量转码', () => {
  it('整块中文', () => {
    const t = createByteTranscoder('gbk')
    // 中文 = D6 D0 CE C4
    expect(toStr(t.feed(Buffer.from([0xd6, 0xd0, 0xce, 0xc4])))).toBe('中文')
  })

  it('双字节跨 TCP 分包（lead/trail 分离）', () => {
    const t = createByteTranscoder('gbk')
    // 中 = D6 D0，拆成两段
    expect(t.feed(Buffer.from([0xd6])).length).toBe(0)
    expect(toStr(t.feed(Buffer.from([0xd0])))).toBe('中')
  })

  it('三块交错切分不丢字', () => {
    const t = createByteTranscoder('gbk')
    const a = t.feed(Buffer.from([0xd6]))
    const b = t.feed(Buffer.from([0xd0, 0xce]))
    const c = t.feed(Buffer.from([0xc4]))
    expect(toStr(a) + toStr(b) + toStr(c)).toBe('中文')
  })

  it('ASCII / 控制序列原样保留（VT 不受影响）', () => {
    const t = createByteTranscoder('gbk')
    const input = Buffer.from('rp2# show clock\r\n\x1b[0m', 'ascii')
    expect(eq(t.feed(input), input)).toBe(true)
  })

  it('结尾半字符 flush 以替换符收尾', () => {
    const t = createByteTranscoder('gbk')
    expect(t.feed(Buffer.from([0xd6])).length).toBe(0)
    expect(toStr(t.flush())).toContain('\uFFFD')
  })
})

describe('Big5 → UTF-8 增量转码', () => {
  it('整块 + 跨分包', () => {
    const t = createByteTranscoder('big5')
    // 中 = A4 A4
    expect(t.feed(Buffer.from([0xa4])).length).toBe(0)
    expect(toStr(t.feed(Buffer.from([0xa4])))).toBe('中')
  })
})

describe('utf-8：恒等透传（不变量，零改动）', () => {
  it('原样返回，不改变字节', () => {
    const t = createByteTranscoder('utf-8')
    const input = Buffer.from('中文 abc \x1b[31m', 'utf8')
    expect(eq(t.feed(input), input)).toBe(true)
  })

  it('flush 为空', () => {
    const t = createByteTranscoder('utf-8')
    expect(t.flush().length).toBe(0)
  })
})
