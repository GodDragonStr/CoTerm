import { createServer } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { EventBus } from '@coterm/core/obs/events'
import { Metrics } from '@coterm/core/obs/metrics'
import { genericTelnet } from '@coterm/core/device/profiles/generic-telnet'
import { TelnetTransport } from '@coterm/transport-telnet'
import { DeviceSession } from './session.js'

const servers: Array<{ close: () => void }> = []
afterEach(() => {
  for (const s of servers.splice(0)) s.close()
})

function startGbkServer(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer((socket) => {
      socket.setNoDelay(true)
      socket.on('error', () => undefined)
      let stage: 'user' | 'pass' | 'shell' = 'user'
      socket.write('Username:')
      let sent = false
      socket.on('data', (chunk) => {
        const text = chunk.toString('utf8')
        if (stage === 'user') {
          stage = 'pass'
          socket.write('Password:')
          return
        }
        if (stage === 'pass') {
          stage = 'shell'
          socket.write('\r\nrp2# ')
          if (!sent) {
            sent = true
            const gbk = Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0x0d, 0x0a]) // 中文\r\n
            socket.write(gbk.subarray(0, 1)) // D6 单独一包
            setTimeout(() => socket.write(gbk.subarray(1)), 40)
          }
          return
        }
        if (/[\r\n]/.test(text)) socket.write('\r\nrp2# ')
      })
    })
    servers.push({ close: () => server.close() })
    server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port))
  })
}

describe('GBK 真实传输集成（transport + session）', () => {
  it('真实 TelnetTransport 下 GBK 中文跨包 → 屏幕 UTF-8 正确、transcript 正确', async () => {
    const port = await startGbkServer()
    const bus = new EventBus()
    const transport = new TelnetTransport({ bus, profile: genericTelnet, loginTimeoutMs: 5000 })
    const session = new DeviceSession({ transport, profile: genericTelnet, bus, metrics: new Metrics(), cols: 80, charset: 'gbk' })
    const chunks: Buffer[] = []
    const lines: Array<{ text: string }> = []
    session.onData((c) => chunks.push(Buffer.from(c)))
    session.onLines((l) => lines.push(...l))
    await session.start({ host: '127.0.0.1', port, user: 'who', password: 'pw' })
    await new Promise((r) => setTimeout(r, 400))
    const screen = Buffer.concat(chunks).toString('utf8')
    console.log('SCREEN=', JSON.stringify(screen))
    expect(screen).toContain('中文')
    expect(screen).not.toContain('\uFFFD')
    expect(lines.some((l) => l.text.includes('中文'))).toBe(true)
    await session.dispose()
  }, 15_000)
})
