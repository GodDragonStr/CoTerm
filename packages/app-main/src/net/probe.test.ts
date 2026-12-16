import { createServer } from 'node:net'
import { describe, expect, it } from 'vitest'
import { explainConnectError, probeTcp } from './probe.js'

describe('TCP 连通性探测', () => {
  it('端口开放返回 ok 并带耗时', async () => {
    const srv = createServer(() => undefined)
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    const port = (srv.address() as { port: number }).port
    const r = await probeTcp('127.0.0.1', port, 1000)
    expect(r.ok).toBe(true)
    srv.close()
  })

  it('端口未监听返回 refused', async () => {
    const r = await probeTcp('127.0.0.1', 1, 1000)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(['refused', 'error']).toContain(r.reason)
  })
})

describe('连接错误翻译', () => {
  const t = (protocol: 'ssh' | 'telnet') => ({ host: '10.0.0.1', port: 22, protocol })

  it('ECONNREFUSED → 端口未监听，并提示协议可能选错', () => {
    const f = explainConnectError(new Error('connect ECONNREFUSED 10.0.0.1:22'), t('ssh'))
    expect(f.kind).toBe('refused')
    expect(f.summary).toContain('没有服务在监听')
    expect(f.hint).toMatch(/telnet|ssh/)
  })

  it('超时 → 网络不可达', () => {
    const f = explainConnectError(new Error('connect ETIMEDOUT'), t('telnet'))
    expect(f.kind).toBe('timeout')
  })

  it('认证失败 → 账号或密码被拒绝', () => {
    const f = explainConnectError(new Error('Authentication failed'), t('ssh'))
    expect(f.kind).toBe('auth')
  })

  it('未知错误保留原文', () => {
    const f = explainConnectError(new Error('boom'), t('telnet'))
    expect(f.kind).toBe('unknown')
    expect(f.summary).toBe('boom')
  })
})

describe('端口服务识别（消除协议选错）', () => {
  it('探测当前端口 + 常见端口，并标注 current', async () => {
    const { createServer } = await import('node:net')
    const srv = createServer((sock) => {
      sock.on('error', () => undefined)
      sock.write('SSH-2.0-OpenSSH_8.3\r\n')
    })
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    const port = (srv.address() as { port: number }).port
    const { diagnosePorts } = await import('./probe.js')
    const rows = await diagnosePorts('127.0.0.1', { currentPort: port, ports: [port], timeoutMs: 1500 })
    const cur = rows.find((r) => r.current === true)
    expect(cur?.ok).toBe(true)
    expect(cur?.service).toBe('ssh')
    srv.close()
  })

  it('端口 accept 后立即被对端 reset：探测正常返回且不抛未捕获异常', async () => {
    const { createServer } = await import('node:net')
    const sockets: import('node:net').Socket[] = []
    const srv = createServer((sock) => {
      sock.on('error', () => undefined)
      sockets.push(sock)
      sock.resetAndDestroy() // 立刻 RST（模拟"设备接受连接后立即重置"）
    })
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    const port = (srv.address() as { port: number }).port
    const r = await probeTcp('127.0.0.1', port, 1000)
    // 连接已建立即返回 ok（随后的 RST 由常驻 error 监听吸收，不再冒泡为未捕获异常）
    expect(typeof r.ok).toBe('boolean')
    await new Promise<void>((done) => setTimeout(done, 120))
    for (const s of sockets) s.destroy()
    srv.close()
  })
})

describe('SSH 主机指纹被拒的翻译（CoTerm 连不上的真实原因）', () => {
  it('host denied → 提示勾选「信任该主机的指纹」并带上指纹', () => {
    const f = explainConnectError(new Error('host key rejected: SHA256:abc123XYZ='), { host: 'h', port: 22, protocol: 'ssh' })
    expect(f.kind).toBe('hostkey')
    expect(f.hint).toContain('信任该主机的指纹')
    expect(f.summary).toContain('SHA256:abc123XYZ=')
  })
  it('Host denied (verification failed) 同样命中', () => {
    const f = explainConnectError(new Error('Host denied (verification failed)'), { host: 'h', port: 22, protocol: 'ssh' })
    expect(f.kind).toBe('hostkey')
  })
})
