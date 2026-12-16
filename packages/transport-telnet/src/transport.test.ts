import { createServer, type Server, type Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { TelnetTransport } from './transport.js'
import { EventBus, type CotermEvent } from '@coterm/core/obs/events'
import { zteZxr10 } from '@coterm/core/device/profiles/zte-zxr10'
import type { TransportState } from '@coterm/core/transcript/types'

const BANNER = 'Warning: Telnet is not a secure protocol, and it is recommended to use SSH.\r\n\r\nUsername:'
const MOTD = '\r\n\r\n        **********************************************\r\n        Welcome to ZXR10 Carrier-Class High-end Router\r\n        **********************************************\r\n\r\nrp2#'

interface FakeServer {
  port: number
  server: Server
  sockets: Socket[]
  close: () => Promise<void>
}

function startServer(port = 0): Promise<FakeServer> {
  return new Promise((resolve) => {
    const sockets: Socket[] = []
    const server = createServer((socket) => {
      sockets.push(socket)
      socket.on('error', () => undefined) // 客户端异常断开时的 RST 不能变成测试进程的未捕获异常
      let stage = 0
      socket.write(BANNER)
      socket.on('data', (chunk) => {
        const text = chunk.toString()
        if (stage === 0 && text.includes('who')) {
          stage = 1
          socket.write('\r\nPassword:')
          return
        }
        if (stage === 1 && text.includes('pw')) {
          stage = 2
          socket.write(MOTD)
          return
        }
        if (text.includes('terminal length 0')) {
          socket.write(`terminal length 0\r\nrp2#`)
        }
      })
    })
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address()
      const actualPort = typeof addr === 'object' && addr !== null ? addr.port : port
      resolve({
        port: actualPort,
        server,
        sockets,
        close: () =>
          new Promise<void>((done) => {
            for (const s of sockets) s.destroy()
            server.close(() => done())
          }),
      })
    })
  })
}

const tick = () => new Promise((r) => setTimeout(r, 30))

let cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const fn of cleanup) await fn()
  cleanup = []
})

describe('TelnetTransport', () => {
  it('完成登录并进入 ready，状态序列正确', async () => {
    const srv = await startServer()
    cleanup.push(srv.close)
    const t = new TelnetTransport({ bus: new EventBus(), profile: zteZxr10, loginTimeoutMs: 3000 })
    cleanup.push(() => t.dispose())
    const states: TransportState[] = []
    t.onState((s) => states.push(s))
    await t.connect({ host: '127.0.0.1', port: srv.port, credentials: { user: 'who', password: 'pw' } })
    expect(states).toEqual(['connecting', 'authenticating', 'ready'])
  })

  it('登录后写入命令能收到设备回显与提示符', async () => {
    const srv = await startServer()
    cleanup.push(srv.close)
    const t = new TelnetTransport({ bus: new EventBus(), profile: zteZxr10, loginTimeoutMs: 3000 })
    cleanup.push(() => t.dispose())
    const chunks: string[] = []
    t.onData((c) => chunks.push(c.toString()))
    await t.connect({ host: '127.0.0.1', port: srv.port, credentials: { user: 'who', password: 'pw' } })
    t.write('terminal length 0\r\n')
    await tick()
    expect(chunks.join('')).toContain('rp2#')
  })

  it('密码错误时 connect 拒绝而不是永久挂起', async () => {
    const srv = await startServer()
    cleanup.push(srv.close)
    const t = new TelnetTransport({ bus: new EventBus(), profile: zteZxr10, loginTimeoutMs: 300 })
    cleanup.push(() => t.dispose())
    // 服务端只认 pw，这里给错的密码，登录会卡在等提示符
    await expect(t.connect({ host: '127.0.0.1', port: srv.port, credentials: { user: 'who', password: 'nope' } })).rejects.toThrow(
      /login timeout/,
    )
  })

  it('连接建立后立即被对端重置：connect 快速拒绝，不干等超时、不崩溃', async () => {
    const sockets: Socket[] = []
    const server = createServer((socket) => {
      sockets.push(socket)
      socket.on('error', () => undefined)
      socket.resetAndDestroy() // 立刻 RST，模拟设备接受连接后马上重置
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const port = (server.address() as { port: number }).port
    const t = new TelnetTransport({ bus: new EventBus(), profile: zteZxr10, loginTimeoutMs: 2000 })
    cleanup.push(async () => {
      for (const s of sockets) s.destroy()
      await new Promise<void>((done) => server.close(() => done()))
    })
    cleanup.push(() => t.dispose())
    const started = Date.now()
    await expect(t.connect({ host: '127.0.0.1', port, credentials: { user: 'who', password: 'pw' } })).rejects.toThrow()
    // 必须是快速失败（socket 错误触发登录等待者失败），而不是干等 2s 登录超时
    expect(Date.now() - started).toBeLessThan(1500)
  })

  it('连接被对端销毁后状态转 error，重连成功后回到 ready', async () => {
    const srv = await startServer()
    const t = new TelnetTransport({
      bus: new EventBus(),
      profile: zteZxr10,
      loginTimeoutMs: 3000,
      retryDelaysMs: [10, 20, 30],
    })
    cleanup.push(() => t.dispose())
    const states: TransportState[] = []
    t.onState((s) => states.push(s))
    await t.connect({ host: '127.0.0.1', port: srv.port, credentials: { user: 'who', password: 'pw' } })

    for (const s of srv.sockets) s.destroy()
    srv.server.close()
    await tick()
    expect(states).toContain('error')

    const again = await startServer(srv.port)
    cleanup.push(again.close)
    const ok = await t.reconnect()
    expect(ok).toBe(true)
    expect(states[states.length - 1]).toBe('ready')
  })

  it('重连耗尽后返回 false 并发出 E_RECONNECT_EXHAUSTED', async () => {
    const srv = await startServer()
    const events: CotermEvent[] = []
    const bus = new EventBus((e) => events.push(e))
    const t = new TelnetTransport({ bus, profile: zteZxr10, loginTimeoutMs: 500, retryDelaysMs: [5, 5, 5] })
    cleanup.push(() => t.dispose())
    await t.connect({ host: '127.0.0.1', port: srv.port, credentials: { user: 'who', password: 'pw' } })
    await srv.close()

    const ok = await t.reconnect()
    expect(ok).toBe(false)
    const codes = events.filter((e): e is Extract<CotermEvent, { type: 'transport.error' }> => e.type === 'transport.error').map((e) => e.code)
    expect(codes).toContain('E_RECONNECT_EXHAUSTED')
  })
})
