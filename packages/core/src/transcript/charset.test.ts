import { describe, expect, it } from 'vitest'
import { createDecoder } from './charset.js'

describe('增量解码', () => {
  it('GBK 双字节被切成两半时不产生乱码', () => {
    const d = createDecoder('gbk')
    // "配置" 的 GBK 编码 = c5 e4 d6 c3，在 e4 与 d6 之间切开
    const all = Buffer.from([0xc5, 0xe4, 0xd6, 0xc3])
    const a = d.write(all.subarray(0, 2))
    const b = d.write(all.subarray(2))
    expect(a + b).toBe('配置')
    expect(d.pendingBytes()).toBe(0)
  })
  it('跑完仍有残字节时 end() 给出替换符', () => {
    const d = createDecoder('gbk')
    expect(d.write(Buffer.from([0xc5]))).toBe('')
    expect(d.pendingBytes()).toBe(1)
    expect(d.end()).toContain('\uFFFD')
  })
  it('utf-8 中文同理', () => {
    const d = createDecoder('utf-8')
    const all = Buffer.from('路由器')
    expect(d.write(all.subarray(0, 4)) + d.write(all.subarray(4))).toBe('路由器')
  })
  it('ASCII 设备（ZTE 实测）逐字节透传', () => {
    const d = createDecoder('utf-8')
    expect(d.write(Buffer.from('rp2# show clock\r\n'))).toBe('rp2# show clock\r\n')
    expect(d.pendingBytes()).toBe(0)
  })
})
