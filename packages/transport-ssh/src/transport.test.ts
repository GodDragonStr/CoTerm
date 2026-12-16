import { describe, expect, it } from 'vitest'
import { generateKeyPairSync } from 'node:crypto'
import { Server, type Connection } from 'ssh2'
import { EventBus } from '@coterm/core/obs/events'
import { SshTransport } from './transport.js'

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
})

interface FakeSsh {
  port: number
  close: () => Promise<void>
  lastAuth: { method: string; user: string } | undefined
}

/** 进程内假 SSH 服务端：接受密码登录、开 shell、回显输入。 */
async function startFakeSsh(opts: { user: string; password: string }): Promise<FakeSsh> {
  const state: FakeSsh = { port: 0, close: async () => {}, lastAuth: undefined }
  const server = new Server({ hostKeys: [privateKey] }, (conn: Connection) => {
    conn.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.username === opts.user && ctx.password === opts.password) {
        state.lastAuth = { method: 'password', user: ctx.username }
        ctx.accept()
      } else if (ctx.method === 'none') {
        ctx.reject(['password'])
      } else {
        ctx.reject()
      }
    })
    conn.on('ready', () => {
      conn.on('session', (accept) => {
        const session = accept()
        session.on('pty', (acceptPty) => acceptPty?.())
        session.on('shell', (acceptShell) => {
          const stream = acceptShell()
          stream.write('Warning: SSH is recommended\r\n<HUAWEI>\r\n')
          stream.on('data', (chunk: Buffer) => stream.write(chunk))
        })
      })
    })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  state.port = typeof address === 'object' && address !== null ? address.port : 0
  state.close = () => new Promise<void>((resolve) => server.close(() => resolve()))
  return state
}

describe('SshTransport', () => {
  it('密码登录并进入 ready，能收到 banner', async () => {
    const srv = await startFakeSsh({ user: 'root', password: 'pw' })
    const t = new SshTransport({ bus: new EventBus() })
    try {
      const chunks: string[] = []
      t.onData((c) => chunks.push(c.toString()))
      await t.connect({ host: '127.0.0.1', port: srv.port, credentials: { user: 'root', password: 'pw' }, acceptHostKey: () => true })
      await new Promise((r) => setTimeout(r, 100))
      expect(chunks.join('')).toContain('<HUAWEI>')
      expect(srv.lastAuth).toMatchObject({ method: 'password', user: 'root' })
    } finally {
      await t.dispose()
      await srv.close()
    }
  })

  it('写数据能回显（shell 通路可用）', async () => {
    const srv = await startFakeSsh({ user: 'root', password: 'pw' })
    const t = new SshTransport({ bus: new EventBus() })
    try {
      const chunks: string[] = []
      t.onData((c) => chunks.push(c.toString()))
      await t.connect({ host: '127.0.0.1', port: srv.port, credentials: { user: 'root', password: 'pw' }, acceptHostKey: () => true })
      t.write('display version\r')
      await new Promise((r) => setTimeout(r, 120))
      expect(chunks.join('')).toContain('display version')
    } finally {
      await t.dispose()
      await srv.close()
    }
  })

  it('主机指纹未被接受时拒绝连接（不静默信任）', async () => {
    const srv = await startFakeSsh({ user: 'root', password: 'pw' })
    const t = new SshTransport({ bus: new EventBus() })
    try {
      await expect(
        t.connect({ host: '127.0.0.1', port: srv.port, credentials: { user: 'root', password: 'pw' }, acceptHostKey: () => false }),
      ).rejects.toThrow(/host key/i)
    } finally {
      await t.dispose()
      await srv.close()
    }
  })

  it('密码错误时给出可读错误而不是挂起', async () => {
    const srv = await startFakeSsh({ user: 'root', password: 'pw' })
    const t = new SshTransport({ bus: new EventBus() })
    try {
      await expect(
        t.connect({ host: '127.0.0.1', port: srv.port, credentials: { user: 'root', password: 'wrong' }, acceptHostKey: () => true }),
      ).rejects.toThrow(/auth/i)
    } finally {
      await t.dispose()
      await srv.close()
    }
  })
})
