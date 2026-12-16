import { describe, expect, it } from 'vitest'
import { DO, DONT, IAC, WILL, WONT, parseTelnet, replyTo } from './codec.js'

describe('telnet codec', () => {
  it('设备完全不发 IAC 时原样透传（ZTE 实测行为）', () => {
    const r = parseTelnet(Buffer.from('rp2# show version\r\n'))
    expect(r.data.toString()).toBe('rp2# show version\r\n')
    expect(r.negotiations).toHaveLength(0)
  })
  it('IAC IAC 还原为单个 0xff 数据字节', () => {
    const r = parseTelnet(Buffer.from([0x41, IAC, IAC, 0x42]))
    expect(r.data).toEqual(Buffer.from([0x41, 0xff, 0x42]))
  })
  it('解析 WILL/DO 协商', () => {
    const r = parseTelnet(Buffer.from([IAC, WILL, 1, IAC, DO, 3, 0x41]))
    expect(r.negotiations).toEqual([
      { verb: WILL, option: 1 },
      { verb: DO, option: 3 },
    ])
    expect(r.data.toString()).toBe('A')
  })
  it('拒绝对方的 WILL 用 DONT（RFC 854：客户端不启用任何选项）', () => {
    const out = replyTo([{ verb: WILL, option: 1 }])
    expect(out).toEqual(Buffer.from([IAC, DONT, 1]))
  })
  it('拒绝对方的 DO 用 WONT（客户端不做本地回显）', () => {
    const out = replyTo([{ verb: DO, option: 1 }])
    expect(out).toEqual(Buffer.from([IAC, WONT, 1]))
  })
  it('解析子协商（NAWS 类）且不泄漏进数据', () => {
    const payload = Buffer.from([0, 80, 0, 24])
    const r = parseTelnet(Buffer.from([0x41, IAC, 250, 31, ...payload, IAC, 240, 0x42]))
    expect(r.data.toString()).toBe('AB')
    expect(r.subnegotiations).toEqual([{ option: 31, payload }])
  })
  it('协商被切在两个 chunk 时不误判为数据（分片安全）', () => {
    const first = parseTelnet(Buffer.from([0x41, IAC]))
    expect(first.data.toString()).toBe('A')
    expect(first.pending).toEqual(Buffer.from([IAC]))
  })
})
