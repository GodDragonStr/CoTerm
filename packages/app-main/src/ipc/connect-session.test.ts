import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EventBus } from '@coterm/core/obs/events'
import { genericTelnet } from '@coterm/core/device/profiles/generic-telnet'
import { createHandlers } from './handlers.js'
import { SessionStore, plainCodec, sessionFileIn } from '../store/sessions.js'
import { startFakeZte } from '../../../test-fixtures/src/fake-zte.js'
import { createTelnetTransport } from '../../../transport-telnet/src/index.js'

/**
 * 回归：按 sessionId 连接必须从会话库取参数与密码。
 * 曾经的 bug：connect 忽略了 sessionId、密码为空 → 设备拒绝 → login timeout。
 */
describe('按 sessionId 连接', () => {
  it('从会话库取密码并成功登录', async () => {
    const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 5 })
    const dataDir = await mkdtemp(join(tmpdir(), 'conn-'))
    const store = new SessionStore(sessionFileIn(dataDir), plainCodec)
    const saved = await store.save({
      name: 'rp3',
      group: 'g',
      protocol: 'telnet',
      host: '127.0.0.1',
      port: srv.port,
      user: 'who',
      rememberPassword: true,
      plainPassword: 'pw',
      options: { backspace: 'bs', sendArrows: true, trustHostKey: false, allowLegacy: false },
    })

    const bus = new EventBus()
    const api = createHandlers({
      bus,
      profile: genericTelnet,
      dataDir,
      profileOverride: undefined,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      transportFactory: (o: any) => createTelnetTransport(o),
    } as never)

    const res = await api.connect({ sessionId: saved.id, deviceId: saved.id, protocol: 'telnet', host: '127.0.0.1', port: srv.port, user: 'who', password: '' })
    expect(res.sessionId).toBeTruthy()
    await api.disconnect(res.sessionId)
    await srv.close()
  }, 20000)

  it('会话不存在时给出明确错误，而不是去连一个错误地址', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'conn2-'))
    const api = createHandlers({ bus: new EventBus(), dataDir, profile: genericTelnet } as never)
    await expect(
      api.connect({ sessionId: 'missing-id', deviceId: 'x', protocol: 'telnet', host: '127.0.0.1', port: 1, user: 'u', password: '' }),
    ).rejects.toThrow(/会话不存在/)
  })
})
