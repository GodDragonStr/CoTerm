import { describe, expect, it } from 'vitest'
import { EventBus } from '@coterm/core/obs/events'
import { Metrics } from '@coterm/core/obs/metrics'
import { zteZxr10 } from '@coterm/core/device/profiles/zte-zxr10'
import { CommandPolicy } from '@coterm/core/safety/policy'
import type { TranscriptLine, TransportState } from '@coterm/core/transcript/types'
import { DeviceSession, type TransportLike } from './session.js'

class FakeTransport implements TransportLike {
  private staleCb: ((idleMs: number) => void) | undefined
  fireStale(idleMs = 90_000): void {
    this.staleCb?.(idleMs)
  }
  onStale(cb: (idleMs: number) => void): () => void {
    this.staleCb = cb
    return () => {
      this.staleCb = undefined
    }
  }
  readonly written: string[] = []
  private dataCb: ((c: Buffer) => void) | undefined
  private stateCb: ((s: TransportState) => void) | undefined

  async connect(): Promise<void> {
    this.dataCb?.(Buffer.from('rp2#\r\n'))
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

function makeSession(): { session: DeviceSession; transport: FakeTransport; bus: EventBus } {
  const transport = new FakeTransport()
  const bus = new EventBus()
  const session = new DeviceSession({ transport, profile: zteZxr10, bus, metrics: new Metrics(), cols: 80 })
  return { session, transport, bus }
}

describe('DeviceSession 屏幕数据通路', () => {
  it('原始字节必须流式透传给渲染层（否则打字无回显）', async () => {
    const { session, transport } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    const chunks: string[] = []
    session.onData((c) => chunks.push(c.toString()))
    transport.push('sh')
    transport.push('ow ver')
    // 订阅瞬间会先回放历史字节（连接期间的 rp2#），之后才是新数据
    expect(chunks.join('').endsWith('show ver')).toBe(true)
  })

  it('晚订阅原始流也要能拿到连接期间的字节（否则屏幕空白）', async () => {
    const { session, transport } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    transport.push('Welcome\r\nrp2#\r\n')
    const chunks: string[] = []
    session.onData((c) => chunks.push(c.toString()))
    expect(chunks.join('')).toContain('Welcome')
  })

  it('晚订阅也要能拿到连接期间的历史行（banner 与首个提示符不能丢）', async () => {
    const { session, transport } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    transport.push('Welcome to ZXR10\r\nrp2#\r\n')
    const got: TranscriptLine[] = []
    session.onLines((lines) => got.push(...lines))
    expect(got.map((l) => l.text)).toContain('Welcome to ZXR10')
  })

  it('分页标记不触发自动翻页（不发空格）', async () => {
    const { session, transport } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    transport.push('line1\r\nline2\r\n --More--')
    expect(transport.written).not.toContain(' ')
  })

  it('分页提示不阻塞用户输入（不自动翻页，由用户自己按键）', async () => {
    const { session, transport } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    transport.push(' --More--')
    session.write('q')
    expect(transport.written).toContain('q')
  })

  it('resize 不向设备发送 terminal width 等命令（只做传输层窗口协商）', async () => {
    const { session, transport } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    transport.written.length = 0
    await session.resize(120, 40)
    expect(transport.written).toEqual([])
  })

  it('传输层报疑似断开时通知界面，提示符到达后自动恢复（I2）', async () => {
    const { session, transport } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    const events: number[] = []
    session.onStale((idle) => events.push(idle))
    transport.fireStale(91_000)
    expect(events).toEqual([91_000])
    expect(session.stale).toBe(true)
    transport.push('rp2#\r\n')
    expect(session.stale).toBe(false)
    expect(events).toEqual([91_000, 0])
  })

  it('提示符到达后看门狗复位（不把已完成的命令当 pending）', async () => {
    const { session, transport } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    transport.push('rp2#\r\n')
    expect(session.stale).toBe(false)
  })

  it('用户敲回车后产生一条 origin=user 的审计事件，回显行归属该 cmdId', async () => {
    const { session, transport, bus } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    const sent: Array<{ command: string; origin: string; cmdId: string }> = []
    bus.subscribe((e) => {
      if (e.type === 'command.sent') sent.push({ command: e.command, origin: e.origin, cmdId: e.cmdId })
    })
    const lines: TranscriptLine[] = []
    session.onLines((l) => lines.push(...l))

    session.write('show clock\r')
    expect(transport.written.join('')).toContain('show clock\r')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ command: 'show clock', origin: 'user' })

    transport.push('show clock\r\n')
    const echo = lines.find((l) => l.text === 'show clock')
    expect(echo?.kind).toBe('command')
    expect(echo?.cmdId).toBe(sent[0]?.cmdId)
  })

  it('退格可以修正输入缓冲，空回车不产生审计事件', async () => {
    const { session, transport, bus } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    const sent: string[] = []
    bus.subscribe((e) => {
      if (e.type === 'command.sent') sent.push(e.command)
    })
    session.write('\r')
    session.write('sho\x7fow\r')
    expect(sent).toEqual(['show'])
    // 退格被映射成 0x08（路由器语义），输入缓冲仍然是修正后的 'show'
    expect(transport.written.join('')).toBe('\rsho\x08ow\r')
  })
})

describe('输入映射与实时回显（UX 修复）', () => {
  it('退格默认发 0x08（路由器不认 0x7f）', async () => {
    const { session, transport } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    session.write('ab\x7f')
    expect(transport.written.join('')).toBe('ab\x08')
  })

  it('配置 del 时退格发 0x7f', async () => {
    const transport = new FakeTransport()
    const session = new DeviceSession({ transport, profile: zteZxr10, bus: new EventBus(), metrics: new Metrics(), cols: 80, backspace: 'del' })
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    session.write('ab\x08')
    expect(transport.written.join('')).toBe('ab\x7f')
  })

  it('Delete 键当退格处理', async () => {
    const { session, transport } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    session.write('x\x1b[3~')
    expect(transport.written.join('')).toBe('x\x08')
  })

  it('未完成的输入行会实时推给界面', async () => {
    const { session, transport } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    const partials: string[] = []
    session.onPartial((t) => partials.push(t))
    transport.push('sho')
    transport.push('w ver')
    expect(partials).toEqual(['sho', 'show ver'])
  })
})

describe('方向键透传（路由器历史命令）', () => {
  it('ESC[A/ESC[B 能到达设备，其余 CSI 仍被剥离', async () => {
    const { session, transport } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    session.write('\x1b[A\x1b[B\x1b[3~\x1b[1;5H')
    const sent = transport.written.join('')
    expect(sent).toContain('\x1b[A')
    expect(sent).toContain('\x1b[B')
    expect(sent).not.toContain('\x1b[3~')
    expect(sent).not.toContain('\x1b[1;5H')
    expect(sent).toContain('\x08')
  })

  it('方向键保持原有输入顺序，不被挪到最前', async () => {
    const { session, transport } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    session.write('abc\x1b[Ad')
    // 方向键必须留在原位：abc + ESC[A + d，而不是 ESC[A + abcd
    expect(transport.written.join('')).toBe('abc\x1b[Ad')
  })
})

describe('输入映射按协议区分（SSH shell vs 网络设备）', () => {
  it('raw 模式（SSH shell）：保留 CSI（Home/End/Delete），退格按 bs 归一为 0x08', async () => {
    const transport = new FakeTransport()
    const session = new DeviceSession({ transport, profile: zteZxr10, bus: new EventBus(), metrics: new Metrics(), cols: 80, inputMode: 'raw' })
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    session.write('\x1b[H\x1b[F\x1b[3~\x7f')
    expect(transport.written.join('')).toBe('\x1b[H\x1b[F\x1b[3~\x08')
  })

  it('raw 模式：退格选项 del 时 0x08→0x7f', async () => {
    const transport = new FakeTransport()
    const session = new DeviceSession({ transport, profile: zteZxr10, bus: new EventBus(), metrics: new Metrics(), cols: 80, inputMode: 'raw', backspace: 'del' })
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    session.write('\x08')
    expect(transport.written.join('')).toBe('\x7f')
  })

  it('device 模式关闭方向键时，方向键被剥离而普通文本保留', async () => {
    const transport = new FakeTransport()
    const session = new DeviceSession({ transport, profile: zteZxr10, bus: new EventBus(), metrics: new Metrics(), cols: 80, sendArrows: false })
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    session.write('a\x1b[Ab')
    expect(transport.written.join('')).toBe('ab')
  })
})

describe('Agent 下发命令（MCP 接入）', () => {
  const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

  it('只读命令经 executor 下发，返回 ok 且事件带 actor', async () => {
    const { session, transport, bus } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    const sent: Array<{ command: string; origin: string; actor?: { kind: string; name?: string } }> = []
    bus.subscribe((e) => {
      if (e.type === 'command.sent') sent.push({ command: e.command, origin: e.origin, actor: e.actor })
    })

    const p = session.sendCommand('show clock', { actor: { kind: 'ai', name: 'opencode' } })
    expect(transport.written.join('')).toContain('show clock\r')
    transport.push('show clock\r\n08:00:00 UTC Tue\r\nrp2#\r\n')

    const r = await p
    expect(r.status).toBe('ok')
    expect(r.status === 'ok' ? r.output : '').toContain('08:00:00')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ command: 'show clock', origin: 'agent', actor: { kind: 'ai', name: 'opencode' } })
  })

  it('命令回显行带上 actor，供 UI 区分 AI 操作', async () => {
    const { session, transport } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    const lines: TranscriptLine[] = []
    session.onLines((l) => lines.push(...l))
    const p = session.sendCommand('show version', { actor: { kind: 'ai', name: 'opencode' } })
    transport.push('show version\r\nrp2#\r\n')
    await p
    const echo = lines.find((l) => l.text === 'show version')
    expect(echo?.kind).toBe('command')
    expect(echo?.actor).toMatchObject({ kind: 'ai', name: 'opencode' })
  })

  it('危险命令挂起审批：返回 pending_approval 且未下发，批准后才执行', async () => {
    const { session, transport, bus } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    const events: string[] = []
    bus.subscribe((e) => {
      if (e.type === 'command.pending_approval' || e.type === 'command.approved' || e.type === 'command.rejected') events.push(e.type)
    })

    const r = await session.sendCommand('reload', { actor: { kind: 'ai', name: 'opencode' } })
    expect(r.status).toBe('pending_approval')
    expect(transport.written.join('')).not.toContain('reload')
    expect(events).toContain('command.pending_approval')

    if (r.status !== 'pending_approval') throw new Error('unreachable')
    session.resolveApproval(r.approvalId, 'approve')
    await tick()
    expect(transport.written.join('')).toContain('reload\r')
    expect(events).toContain('command.approved')
    transport.push('rp2#\r\n')
  })

  it('审批被拒绝时不下发', async () => {
    const { session, transport, bus } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    const events: string[] = []
    bus.subscribe((e) => {
      if (e.type === 'command.rejected') events.push(e.type)
    })
    const r = await session.sendCommand('reboot', { actor: { kind: 'ai' } })
    if (r.status !== 'pending_approval') throw new Error('unreachable')
    session.resolveApproval(r.approvalId, 'reject')
    await tick()
    expect(transport.written.join('')).not.toContain('reboot')
    expect(events).toContain('command.rejected')
  })

  it('deny 策略直接拒绝且不下发', async () => {
    const transport = new FakeTransport()
    const session = new DeviceSession({
      transport,
      profile: zteZxr10,
      bus: new EventBus(),
      metrics: new Metrics(),
      cols: 80,
      policy: new CommandPolicy({ deny: ['^\\s*reload'] }),
    })
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    await expect(session.sendCommand('reload', { actor: { kind: 'ai' } })).rejects.toThrow()
    expect(transport.written.join('')).not.toContain('reload')
  })

  it('startCommand 异步下发并可通过 waitCommand 跟踪进度，cancelCommand 可中断', async () => {
    const { session, transport } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    const started = await session.startCommand('ping -c 100', { actor: { kind: 'ai', name: 'opencode' }, timeoutMs: 0 })
    expect(started.status).toBe('running')
    if (started.status !== 'running') throw new Error('unreachable')
    expect(transport.written.join('')).toContain('ping -c 100\r')

    transport.push('ping -c 100\r\nreply from 1.1.1.1\r\n')
    const mid = await session.waitCommand(started.cmdId, 20)
    expect(mid?.status).toBe('running')
    expect(mid?.lastLine).toBe('reply from 1.1.1.1')
    expect(mid?.lineCount).toBeGreaterThanOrEqual(2)

    expect(session.cancelCommand(started.cmdId)).toBe(true)
    const cancelled = await session.waitCommand(started.cmdId, 100)
    expect(cancelled?.status).toBe('cancelled')
    expect(transport.written.join('')).toContain('\x03')
    expect(session.getCommand(started.cmdId)?.status).toBe('cancelled')
    transport.push('rp2#\r\n')
  })

  it('startCommand 完成并返回 ok 快照', async () => {
    const { session, transport } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    const started = await session.startCommand('show clock', { actor: { kind: 'ai' } })
    if (started.status !== 'running') throw new Error('unreachable')
    const waiting = session.waitCommand(started.cmdId, 200)
    transport.push('rp2#\r\n')
    const snap = await waiting
    expect(snap?.status).toBe('ok')
  })

  it('startCommand 同样遵守危险命令审批', async () => {
    const { session, transport } = makeSession()
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    const r = await session.startCommand('reload', { actor: { kind: 'ai' } })
    expect(r.status).toBe('pending_approval')
    if (r.status !== 'pending_approval') throw new Error('unreachable')
    expect(transport.written.join('')).not.toContain('reload')
    session.resolveApproval(r.approvalId, 'approve')
    await tick()
    expect(transport.written.join('')).toContain('reload\r')
    transport.push('rp2#\r\n')
  })
})

describe('字符集转码（GBK，M-BASE-1）', () => {
  it('GBK 中文跨分包：屏幕得到 UTF-8、transcript 文本正确、不丢字无替换符', async () => {
    const transport = new FakeTransport()
    const session = new DeviceSession({ transport, profile: zteZxr10, bus: new EventBus(), metrics: new Metrics(), cols: 80, charset: 'gbk' })
    await session.start({ host: 'h', port: 1, user: 'u', password: 'p' })
    const chunks: Buffer[] = []
    session.onData((c) => chunks.push(Buffer.from(c)))
    const lines: TranscriptLine[] = []
    session.onLines((l) => lines.push(...l))

    // '中文' GBK = D6 D0 CE C4；刻意把 '中' 的尾字节与 '文' 的首字节分包
    transport.pushBytes(Uint8Array.from([0xd6]))
    transport.pushBytes(Uint8Array.from([0xd0, 0xce]))
    transport.pushBytes(Uint8Array.from([0xc4, 0x0d, 0x0a]))

    const screen = Buffer.concat(chunks).toString('utf8')
    expect(screen).toContain('中文')
    expect(screen).not.toContain('\uFFFD')
    expect(lines.map((l) => l.text)).toContain('中文')
  })
})
