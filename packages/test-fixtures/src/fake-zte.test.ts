import { afterEach, describe, expect, it } from 'vitest'
import { startFakeZte, type FakeZteHandle } from './fake-zte.js'
import { TelnetTransport } from '@coterm/transport-telnet'
import { EventBus } from '@coterm/core/obs/events'
import { zteZxr10 } from '@coterm/core/device/profiles/zte-zxr10'

let handle: FakeZteHandle | undefined
let transport: TelnetTransport | undefined

afterEach(async () => {
  await transport?.dispose()
  transport = undefined
  await handle?.close()
  handle = undefined
})

async function connect(): Promise<{ text: () => string }> {
  handle = await startFakeZte({ user: 'who', password: 'pw', totalLines: 40 })
  transport = new TelnetTransport({ bus: new EventBus(), profile: zteZxr10, loginTimeoutMs: 3000 })
  const chunks: string[] = []
  transport.onData((c) => chunks.push(c.toString()))
  await transport.connect({ host: '127.0.0.1', port: handle.port, credentials: { user: 'who', password: 'pw' } })
  return { text: () => chunks.join('') }
}

describe('fake ZTE 设备', () => {
  it('可完成登录并回显命令', async () => {
    const t = await connect()
    transport?.write('terminal length 0\r\n')
    await new Promise((r) => setTimeout(r, 80))
    expect(t.text()).toContain('rp2#')
    expect(handle?.connections()).toBe(1)
  })

  it('未关分页时输出 --More--，关掉后不再出现', async () => {
    const t = await connect()
    transport?.write('show version\r\n')
    await new Promise((r) => setTimeout(r, 150))
    expect(t.text()).toContain('--More--')

    transport?.write(' ')
    await new Promise((r) => setTimeout(r, 100))
    transport?.write('terminal length 0\r\n')
    await new Promise((r) => setTimeout(r, 100))
    const before = t.text().split('--More--').length
    transport?.write('show version\r\n')
    await new Promise((r) => setTimeout(r, 200))
    expect(t.text().split('--More--').length).toBe(before)
  })

  it('非法命令返回 %Error 140303', async () => {
    const t = await connect()
    transport?.write('screen-length 0\r\n')
    await new Promise((r) => setTimeout(r, 100))
    expect(t.text()).toContain('%Error 140303')
  })

  it('show clock 返回 UTC 时间', async () => {
    const t = await connect()
    transport?.write('show clock\r\n')
    await new Promise((r) => setTimeout(r, 100))
    expect(t.text()).toContain('16:34:28 UTC Tue Nov 17 2026')
  })
})
