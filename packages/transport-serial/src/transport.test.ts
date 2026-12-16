import { describe, expect, it } from 'vitest'
import { EventBus } from '@coterm/core/obs/events'
import { SerialTransport, type SerialStream } from './transport.js'

class FakeStream implements SerialStream {
  written: Array<string | Uint8Array> = []
  destroyed = false
  private dataCb: ((c: Buffer) => void) | undefined
  private errorCb: ((e: Error) => void) | undefined
  private closeCb: (() => void) | undefined

  write(data: string | Uint8Array): boolean {
    this.written.push(data)
    return true
  }
  on(event: 'data' | 'error' | 'close', cb: ((c: Buffer) => void) | ((e: Error) => void) | (() => void)): void {
    if (event === 'data') this.dataCb = cb as (c: Buffer) => void
    else if (event === 'error') this.errorCb = cb as (e: Error) => void
    else this.closeCb = cb as () => void
  }
  destroy(): void {
    this.destroyed = true
    this.closeCb?.()
  }
  push(text: string): void {
    this.dataCb?.(Buffer.from(text))
  }
  fail(err: Error): void {
    this.errorCb?.(err)
  }
}

describe('SerialTransport', () => {
  it('打开串口：把 host/port 当作设备路径/波特率，就绪后转发数据与写出', async () => {
    const stream = new FakeStream()
    let openedWith: { path: string; baud: number } | undefined
    const t = new SerialTransport({
      bus: new EventBus(),
      openStream: async (path, baud) => {
        openedWith = { path, baud }
        return stream
      },
    })
    const states: string[] = []
    t.onState((s) => states.push(s))
    const got: Buffer[] = []
    t.onData((c) => got.push(c))

    await t.connect({ host: '/dev/ttyUSB0', port: 115200 })
    expect(openedWith).toEqual({ path: '/dev/ttyUSB0', baud: 115200 })
    expect(states).toEqual(['connecting', 'ready'])

    stream.push('hello')
    expect(Buffer.concat(got).toString()).toBe('hello')

    t.write('abc')
    expect(stream.written).toEqual(['abc'])

    await t.dispose()
    expect(stream.destroyed).toBe(true)
    expect(states).toEqual(['connecting', 'ready', 'closed'])
  })

  it('非法波特率回落到 9600', async () => {
    const stream = new FakeStream()
    let baud = 0
    const t = new SerialTransport({
      bus: new EventBus(),
      openStream: async (_p, b) => {
        baud = b
        return stream
      },
    })
    await t.connect({ host: '/dev/ttyS0', port: 0 })
    expect(baud).toBe(9600)
  })

  it('打开失败 → error 状态并抛出', async () => {
    const t = new SerialTransport({ bus: new EventBus(), openStream: async () => Promise.reject(new Error('no such device')) })
    const states: Array<{ s: string; code?: string }> = []
    t.onState((s, e) => states.push({ s, ...(e === undefined ? {} : { code: e.code }) }))
    await expect(t.connect({ host: '/dev/nope', port: 9600 })).rejects.toThrow(/no such device/)
    expect(states).toEqual([{ s: 'connecting' }, { s: 'error', code: 'E_SERIAL' }])
  })

  it('底层错误转 error 状态，关闭转 closed', async () => {
    const stream = new FakeStream()
    const t = new SerialTransport({ bus: new EventBus(), openStream: async () => stream })
    const states: string[] = []
    t.onState((s) => states.push(s))
    await t.connect({ host: '/dev/ttyUSB1', port: 9600 })
    stream.fail(new Error('read fail'))
    stream.destroy()
    expect(states).toEqual(['connecting', 'ready', 'error', 'closed'])
  })
})
