import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createHandlers } from './handlers.js'
import { EventBus } from '@coterm/core/obs/events'
import { Metrics } from '@coterm/core/obs/metrics'
import { zteZxr10 } from '@coterm/core/device/profiles/zte-zxr10'
import type { TransportLike } from '../session.js'
import type { TranscriptLine, TransportState } from '@coterm/core/transcript/types'

class FakeTransport implements TransportLike {
  readonly written: string[] = []
  connectOpts: { credentials?: { privateKey?: Buffer | string; passphrase?: string } } | undefined
  /** 登录期间要吐的 banner（检测厂牌用）。 */
  banner = 'rp2#'
  private dataCb: ((c: Buffer) => void) | undefined
  private stateCb: ((s: TransportState) => void) | undefined

  async connect(o?: { credentials?: { privateKey?: Buffer | string; passphrase?: string } }): Promise<void> {
    this.connectOpts = o
    this.stateCb?.('connecting')
    this.stateCb?.('ready')
    this.dataCb?.(Buffer.from(`${this.banner}\r\n`))
  }
  write(data: string): void {
    this.written.push(data)
  }
  onData(cb: (c: Buffer) => void): () => void {
    this.dataCb = cb
    return () => {
      this.dataCb = undefined
    }
  }
  onState(cb: (s: TransportState) => void): () => void {
    this.stateCb = cb
    return () => {
      this.stateCb = undefined
    }
  }
  async dispose(): Promise<void> {}
  push(text: string): void {
    this.dataCb?.(Buffer.from(text))
  }
  pushBytes(bytes: Uint8Array): void {
    this.dataCb?.(Buffer.from(bytes))
  }
}

function deps(overrides: Record<string, unknown> = {}) {
  return {
    bus: new EventBus(),
    metrics: new Metrics(),
    profile: zteZxr10,
    preflight: () => ({ ok: true, missing: [], glibcTooOld: false }),
    createTransport: () => new FakeTransport(),
    probe: async () => {},
    ...overrides,
  }
}

describe('IPC handlers', () => {
  it('缺少依赖库时 connect 拒绝并给出中文原因', async () => {
    const api = createHandlers(deps({ preflight: () => ({ ok: false, missing: ['libsecret-1.so.0'], glibcTooOld: false }) }))
    await expect(
      api.connect({ deviceId: 'd', protocol: 'telnet', host: 'h', port: 1, user: 'u', password: 'p' }),
    ).rejects.toThrow(/libsecret-1\.so\.0/)
  })

  it('glibc 过旧时给出明确提示', async () => {
    const api = createHandlers(deps({ preflight: () => ({ ok: false, missing: [], glibcTooOld: true }) }))
    await expect(
      api.connect({ deviceId: 'd', protocol: 'telnet', host: 'h', port: 1, user: 'u', password: 'p' }),
    ).rejects.toThrow(/glibc/)
  })

  it('未知 sessionId 的 write 被忽略而不抛', () => {
    const api = createHandlers(deps())
    expect(() => api.write('nope', 'x')).not.toThrow()
  })

  it('connect 成功后返回 sessionId，写入走传输层', async () => {
    const transport = new FakeTransport()
    const api = createHandlers(deps({ createTransport: () => transport }))
    const { sessionId } = await api.connect({ deviceId: 'd', protocol: 'telnet', host: 'h', port: 1, user: 'u', password: 'p' })
    expect(sessionId).toMatch(/[0-9a-f-]{36}/)
    api.write(sessionId, 'show clock\r')
    expect(transport.written).toContain('show clock\r')
  })

  it('会话行会通过 onLines 推给渲染层', async () => {
    const transport = new FakeTransport()
    const api = createHandlers(deps({ createTransport: () => transport }))
    const got: TranscriptLine[] = []
    const { sessionId } = await api.connect({ deviceId: 'd', protocol: 'telnet', host: 'h', port: 1, user: 'u', password: 'p' })
    api.onLines(sessionId, (lines) => got.push(...lines))
    transport.push('show version\r\nZXR10 M6000-3S\r\nrp2#\r\n')
    expect(got.map((l) => l.text)).toContain('ZXR10 M6000-3S')
    expect(got.some((l) => l.kind === 'prompt')).toBe(true)
  })

  it('提示符不带换行时也能结束命令（ZTE 实测行为，回归用例）', async () => {
    const transport = new FakeTransport()
    const api = createHandlers(deps({ createTransport: () => transport }))
    const { sessionId } = await api.connect({ deviceId: 'd', protocol: 'telnet', host: 'h', port: 1, user: 'u', password: 'p' })
    const got: TranscriptLine[] = []
    api.onLines(sessionId, (lines) => got.push(...lines))
    // 设备回显命令 + 输出，最后给一个"没有 CRLF"的提示符
    transport.push('show clock\r\n18:17:55 UTC Tue Nov 17 2026\r\nrp2#')
    expect(got.some((l) => l.text === 'rp2#' && l.kind === 'prompt')).toBe(true)
  })

  it('disconnect 之后会话被移除', async () => {
    const api = createHandlers(deps())
    const { sessionId } = await api.connect({ deviceId: 'd', protocol: 'telnet', host: 'h', port: 1, user: 'u', password: 'p' })
    await api.disconnect(sessionId)
    expect(() => api.write(sessionId, 'x')).not.toThrow()
  })
})

describe('厂牌自动识别', () => {
  it('华为 banner 连上后档案切到 huawei-vrp', async () => {
    const transport = new FakeTransport()
    transport.banner = 'Huawei Versatile Routing Platform Software\nVRP (R) software, Version 8.240\n<HUAWEI>'
    const api = createHandlers(deps({ createTransport: () => transport }))
    const r = await api.connect({ deviceId: 'd', protocol: 'telnet', host: 'h', port: 1, user: 'u', password: 'p' })
    expect(r.profileId).toBe('huawei-vrp')
  })

  it('ZTE banner 仍识别为 zte-zxr10', async () => {
    const transport = new FakeTransport()
    transport.banner = 'Welcome to ZXR10 Carrier-Class High-end Router\nrp2#'
    const api = createHandlers(deps({ createTransport: () => transport }))
    const r = await api.connect({ deviceId: 'd', protocol: 'telnet', host: 'h', port: 1, user: 'u', password: 'p' })
    expect(r.profileId).toBe('zte-zxr10')
  })

  it('指定 profileId 时不覆盖识别结果', async () => {
    const transport = new FakeTransport()
    transport.banner = 'Welcome to ZXR10\nrp2#'
    const api = createHandlers(deps({ createTransport: () => transport }))
    const r = await api.connect({ deviceId: 'd', protocol: 'telnet', host: 'h', port: 1, user: 'u', password: 'p', profileId: 'huawei-vrp' })
    expect(r.profileId).toBe('huawei-vrp')
  })
})

describe('字符集（GBK）入口', () => {
  it('connect charset=gbk：GBK 中文跨分包正确进入 transcript 与屏幕字节', async () => {
    const transport = new FakeTransport()
    const api = createHandlers(deps({ createTransport: () => transport }))
    const got: TranscriptLine[] = []
    const chunks: Buffer[] = []
    const { sessionId } = await api.connect({ deviceId: 'd', protocol: 'telnet', host: 'h', port: 23, user: 'u', password: 'p', charset: 'gbk' })
    api.onLines(sessionId, (lines) => got.push(...lines))
    api.onData(sessionId, (c) => chunks.push(Buffer.from(c)))
    transport.pushBytes(Uint8Array.from([0xd6]))
    transport.pushBytes(Uint8Array.from([0xd0, 0xce]))
    transport.pushBytes(Uint8Array.from([0xc4, 0x0d, 0x0a]))
    expect(Buffer.concat(chunks).toString('utf8')).toContain('中文')
    expect(got.map((l) => l.text)).toContain('中文')
  })

  it('已存会话分支：保存 charset=gbk 后连接仍按 GBK 解码', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'cst-'))
    const transport = new FakeTransport()
    const api = createHandlers(deps({ createTransport: () => transport, dataDir }))
    const saved = await api.saveDevice({
      name: 'd',
      group: '',
      protocol: 'telnet',
      host: 'h',
      port: 23,
      user: 'u',
      rememberPassword: false,
      options: { backspace: 'bs', sendArrows: true, trustHostKey: false, allowLegacy: false, charset: 'gbk' },
    } as never)
    const id = (saved as { session?: { id?: string } }).session?.id ?? ''
    const got: TranscriptLine[] = []
    const chunks: Buffer[] = []
    const { sessionId } = await api.connect({ deviceId: id, sessionId: id, protocol: 'telnet', host: 'h', port: 23, user: 'u', password: 'p', charset: 'gbk' })
    api.onLines(sessionId, (l) => got.push(...l))
    api.onData(sessionId, (c) => chunks.push(Buffer.from(c)))
    transport.pushBytes(Uint8Array.from([0xd6]))
    transport.pushBytes(Uint8Array.from([0xd0, 0xce]))
    transport.pushBytes(Uint8Array.from([0xc4, 0x0d, 0x0a]))
    expect(Buffer.concat(chunks).toString('utf8')).toContain('中文')
    expect(got.map((l) => l.text)).toContain('中文')
  })
})

describe('串口接入', () => {
  it('protocol=serial：按 host=设备路径 / port=波特率 连接，且不跑设备探测', async () => {
    let probed = 0
    const transport = new FakeTransport()
    const api = createHandlers(deps({ createTransport: () => transport, probe: async () => { probed += 1 } }))
    const { sessionId } = await api.connect({ deviceId: 'd', protocol: 'serial', host: '/dev/ttyUSB0', port: 115200, user: '', password: '' })
    expect(sessionId).toMatch(/[0-9a-f-]{36}/)
    expect(probed).toBe(0)
  })
})

describe('SSH 私钥认证', () => {
  it('privateKeyPath 读取私钥并透传给传输层（含口令）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'key-'))
    const keyPath = join(dir, 'id')
    await writeFile(keyPath, 'PRIVATEKEY-CONTENT')
    const transport = new FakeTransport()
    const api = createHandlers(deps({ createTransport: () => transport }))
    await api.connect({ deviceId: 'd', protocol: 'ssh', host: 'h', port: 22, user: 'u', password: '', trustHostKey: true, privateKeyPath: keyPath, passphrase: 'pp' })
    const key = transport.connectOpts?.credentials?.privateKey
    expect(key).toBeDefined()
    expect(Buffer.from(key as Buffer).toString('utf8')).toBe('PRIVATEKEY-CONTENT')
    expect(transport.connectOpts?.credentials?.passphrase).toBe('pp')
  })

  it('私钥文件不存在时给出可读错误', async () => {
    const transport = new FakeTransport()
    const api = createHandlers(deps({ createTransport: () => transport }))
    await expect(
      api.connect({ deviceId: 'd', protocol: 'ssh', host: 'h', port: 22, user: 'u', password: '', trustHostKey: true, privateKeyPath: '/nonexistent/does-not-exist' }),
    ).rejects.toThrow(/读取私钥失败/)
  })
})

describe('SSH 协议接入', () => {
  it('protocol=ssh 时工厂收到 ssh 与老算法开关', async () => {
    const seen: Array<{ protocol?: string; legacy?: boolean }> = []
    const transport = new FakeTransport()
    const api = createHandlers(
      deps({
        createTransport: (o: { protocol?: string; allowLegacyAlgorithms?: boolean }) => {
          seen.push({ protocol: o.protocol, legacy: o.allowLegacyAlgorithms })
          return transport
        },
      }),
    )
    await api.connect({
      deviceId: 'd',
      protocol: 'ssh',
      host: 'h',
      port: 22,
      user: 'u',
      password: 'p',
      allowLegacyAlgorithms: true,
      trustHostKey: true,
    })
    expect(seen[0]).toEqual({ protocol: 'ssh', legacy: true })
  })

  it('SSH 未勾选信任指纹时不静默连接（透传 trustHostKey=false）', async () => {
    let trust: boolean | undefined
    const transport = new FakeTransport()
    transport.connect = async (o: { trustHostKey?: boolean }) => {
      trust = o.trustHostKey
      if (o.trustHostKey !== true) throw new Error('host key rejected')
    }
    const api = createHandlers(deps({ createTransport: () => transport }))
    await expect(
      api.connect({ deviceId: 'd', protocol: 'ssh', host: 'h', port: 22, user: 'u', password: 'p' }),
    ).rejects.toThrow(/host key/)
    expect(trust).toBeUndefined()
  })

  it('SSH 连接不跑 telnet 设备能力探测（不向 shell 灌 terminal length 等命令）', async () => {
    let probed = 0
    const transport = new FakeTransport()
    const api = createHandlers(deps({ createTransport: () => transport, probe: async () => { probed += 1 } }))
    await api.connect({ deviceId: 'd', protocol: 'ssh', host: 'h', port: 22, user: 'u', password: 'p', trustHostKey: true })
    expect(probed).toBe(0)
  })

  it('telnet 连接不再自动执行能力探测（不向设备发送任何终端命令）', async () => {
    let probed = 0
    const api = createHandlers(deps({ probe: async () => { probed += 1 } }))
    await api.connect({ deviceId: 'd', protocol: 'telnet', host: 'h', port: 23, user: 'u', password: 'p' })
    expect(probed).toBe(0)
  })

  it('session.started 事件协议与请求一致（SSH 不再被错记为 telnet）', async () => {
    const bus = new EventBus()
    const protocols: string[] = []
    bus.subscribe((e) => {
      if (e.type === 'session.started') protocols.push(e.protocol)
    })
    const api = createHandlers(deps({ bus, createTransport: () => new FakeTransport() }))
    await api.connect({ deviceId: 'd', protocol: 'ssh', host: 'h', port: 22, user: 'u', password: 'p', trustHostKey: true })
    expect(protocols).toEqual(['ssh'])
  })
})

describe('会话落盘（M3）', () => {
  it('连接即落盘，断开后能在历史里查到并标记为 closed', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'coterm-data-'))
    const transport = new FakeTransport()
    transport.banner = 'Welcome to ZXR10\nrp2#'
    const api = createHandlers(deps({ createTransport: () => transport, dataDir }))
    const { sessionId } = await api.connect({ deviceId: 'zte-rp2', protocol: 'telnet', host: 'h', port: 23, user: 'who', password: 'p' })
    transport.push('show clock\r\n16:34:28 UTC\r\nrp2#\r\n')
    await new Promise((r) => setTimeout(r, 20))
    await api.disconnect(sessionId)

    const list = await api.listSessions('zte-rp2')
    expect(list).toHaveLength(1)
    expect(list[0]?.sessionId).toBe(sessionId)
    expect(list[0]?.status).toBe('closed')
    expect(list[0]?.counters.lines).toBeGreaterThan(0)
    expect(list[0]?.counters.bytesIn).toBeGreaterThan(0)
    expect(await api.listSessions('other-device')).toEqual([])
  })

  it('断线重连按链衔接：历史只显示一条、行号连续、回放包含旧内容与分隔符', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'coterm-chain-'))
    const transports: FakeTransport[] = []
    const api = createHandlers(
      deps({
        dataDir,
        createTransport: () => {
          const t = new FakeTransport()
          t.banner = 'Welcome to ZXR10\nrp2#'
          transports.push(t)
          return t
        },
      }),
    )
    const { sessionId: first } = await api.connect({ deviceId: 'd', protocol: 'telnet', host: 'h', port: 23, user: 'who', password: 'p' })
    transports[0]?.push('before disconnect\r\nrp2#\r\n')
    await new Promise((r) => setTimeout(r, 20))
    await api.disconnect(first)

    const { sessionId: second } = await api.connect({ deviceId: 'd', protocol: 'telnet', host: 'h', port: 23, user: 'who', password: 'p', continuedFrom: first })
    transports[1]?.push('after reconnect\r\nrp2#\r\n')
    await new Promise((r) => setTimeout(r, 20))
    await api.disconnect(second)

    const list = await api.listSessions('d')
    expect(list).toHaveLength(1)
    expect(list[0]?.sessionId).toBe(second)
    expect(list[0]?.rootSessionId).toBe(first)

    const content = await api.readSession(second)
    expect(content).toBeDefined()
    expect(content?.lines.map((l) => l.text)).toEqual(expect.arrayContaining(['before disconnect', 'after reconnect']))
    const ns = content?.lines.map((l) => l.n) ?? []
    expect(ns.every((n, i) => i === 0 || n > (ns[i - 1] ?? 0))).toBe(true)
    const castText = content?.cast.map((e) => e.data).join('') ?? ''
    expect(castText).toContain('before disconnect')
    expect(castText).toContain('已重新连接')
    expect(castText).toContain('after reconnect')
    expect((await api.readSession(first))?.lines.length).toBe(content?.lines.length)
  })

  it('落盘目录不可写时连接仍然成功（只降级为不记录）', async () => {
    const { writeFile } = await import('node:fs/promises')
    const file = join(await mkdtemp(join(tmpdir(), 'coterm-bad-')), 'not-a-dir')
    await writeFile(file, 'x')
    const api = createHandlers(deps({ dataDir: file }))
    const { sessionId } = await api.connect({ deviceId: 'd', protocol: 'telnet', host: 'h', port: 1, user: 'u', password: 'p' })
    expect(sessionId).toMatch(/[0-9a-f-]{36}/)
    expect(await api.listSessions('d')).toEqual([])
  })

  it('Agent 写操作上报带精简意图的 AI 操作活动', async () => {
    const activities: Array<{ kind?: string; op?: string; intent?: string; name?: string; status?: string }> = []
    const api = createHandlers(
      deps({
        sink: {
          lines: () => {},
          data: () => {},
          state: () => {},
          aiActivity: (activity: (typeof activities)[number]) => activities.push(activity),
        },
      }),
    )
    const actor = { kind: 'ai' as const, name: 'opencode', intent: '接入实验设备' }
    const { sessionId } = await api.agent.connect(
      { deviceId: 'd', protocol: 'telnet', host: 'h', port: 1, user: 'u', password: 'p' },
      actor,
    )
    expect(activities.find((a) => a.op === '连接终端')).toMatchObject({
      kind: 'operation',
      intent: '接入实验设备',
      name: 'opencode',
      status: 'ok',
    })
    await api.agent.resize(sessionId, 80, 24, { kind: 'ai', name: 'opencode', intent: '展开窗口\n查看日志' })
    expect(activities.find((a) => a.op === '调整窗口 80×24')).toMatchObject({
      kind: 'operation',
      intent: '展开窗口查看日志',
      status: 'ok',
    })
    await api.agent.disconnect(sessionId, { kind: 'ai', name: 'opencode', intent: '巡检结束' })
    expect(activities.find((a) => a.op === '断开终端')).toMatchObject({
      kind: 'operation',
      intent: '巡检结束',
      sessionId,
    })
  })
})
