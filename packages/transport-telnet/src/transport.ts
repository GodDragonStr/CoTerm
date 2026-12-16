import { Socket } from 'node:net'
import type { DeviceProfile } from '@coterm/core/device/profile'
import type { EventBus } from '@coterm/core/obs/events'
import type { Charset } from '@coterm/core/transcript/charset'
import { createDecoder } from '@coterm/core/transcript/charset'
import type { CotermError, TransportState } from '@coterm/core/transcript/types'
import { IdleWatchdog } from '@coterm/core/net/watchdog'
import { parseTelnet, replyTo } from './codec.js'

export interface LoginCredentials {
  user: string
  password: string
}

export interface ConnectOptions {
  host: string
  port: number
  credentials: LoginCredentials
  timeoutMs?: number
}

export interface TelnetTransportOptions {
  bus: EventBus
  profile: DeviceProfile
  charset?: Charset
  /** 单条 login expect 的等待上限。 */
  loginTimeoutMs?: number
  /** 重连退避（指数），默认 1s/2s/4s。 */
  retryDelaysMs?: number[]
  idleMs?: number
  clock?: () => number
  /** 会话 id：事件流关联用。 */
  sessionId?: string
}

const PROMPT_TAIL = /(?:[\w.\-()[\]~:@/]{1,64}[>#$%]|<[\w.-]{1,48}>)\s*$/

/**
 * telnet 传输：连接、登录（expect 链）、IAC 应答、宽度下发、半开连接看门狗、重连。
 *
 * 设计要点（来自真机实测）：
 * - 设备可能完全不发 IAC → 解析器必须容忍"零协商"；
 * - 服务端回显 → 客户端不写回任何回显；
 * - 不协商 NAWS → 宽度靠命令下发（由上层传 cols 进来）；
 * - 登录失败/半开连接必须能落成 error 状态，不能永久"假连"。
 */
export class TelnetTransport {
  private readonly opts: TelnetTransportOptions
  private socket: Socket | undefined
  private state: TransportState = 'closed'
  private readonly dataCbs = new Set<(chunk: Buffer) => void>()
  private readonly staleCbs = new Set<(idleMs: number) => void>()
  private readonly stateCbs = new Set<(s: TransportState, err?: CotermError) => void>()
  private pendingTelnet = Buffer.alloc(0)
  private decoder = createDecoder('utf-8')
  private loginBuffer = ''
  private waiters: Array<{ re: RegExp; resolve: () => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }> = []
  private lastConnect: ConnectOptions | undefined
  private watchdog: IdleWatchdog | undefined
  private watchdogTimer: ReturnType<typeof setInterval> | undefined

  constructor(o: TelnetTransportOptions) {
    this.opts = o
    this.decoder = createDecoder(o.charset ?? 'utf-8')
  }

  onData(cb: (chunk: Buffer) => void): () => void {
    this.dataCbs.add(cb)
    return () => {
      this.dataCbs.delete(cb)
    }
  }

  onStale(cb: (idleMs: number) => void): () => void {
    this.staleCbs.add(cb)
    return () => {
      this.staleCbs.delete(cb)
    }
  }

  onState(cb: (s: TransportState, err?: CotermError) => void): () => void {
    this.stateCbs.add(cb)
    return () => {
      this.stateCbs.delete(cb)
    }
  }

  async connect(o: ConnectOptions): Promise<void> {
    this.lastConnect = o
    await this.open(o)
  }

  async reconnect(o?: { maxAttempts?: number }): Promise<boolean> {
    const base = this.lastConnect
    if (base === undefined) return false
    const delays = this.opts.retryDelaysMs ?? [1000, 2000, 4000]
    const max = o?.maxAttempts ?? delays.length
    for (let attempt = 0; attempt < max; attempt++) {
      const delay = delays[Math.min(attempt, delays.length - 1)] ?? 1000
      await new Promise((r) => setTimeout(r, delay))
      try {
        await this.open(base)
        return true
      } catch {
        // 继续下一次退避
      }
    }
    this.emitState('error', { code: 'E_RECONNECT_EXHAUSTED', message: '重连失败：已达最大重试次数' })
    return false
  }

  write(data: string): void {
    this.socket?.write(data)
  }

  /** 渲染层背压流控：暂停/恢复 socket 读取。 */
  setPaused(paused: boolean): void {
    if (paused) this.socket?.pause()
    else this.socket?.resume()
  }

  /** 提示符到达（命令结束）时调用：看门狗不能把已完成的命令当作 pending。 */
  markCommandDone(): void {
    this.watchdog?.noteCommandDone()
  }

  /** 发送命令前调用：只有真正的命令才进入"等待回包"状态，普通按键不算。 */
  markCommandSent(): void {
    this.watchdog?.notePendingCommand()
  }

  async resize(cols: number, rows: number): Promise<void> {
    // 设备不支持 NAWS（实测零 IAC），宽度通过档案里的 widthCmd 下发；
    // 这里只记录尺寸，命令由 app 层用 probe 到的模板发送。
    void rows
    this.lastCols = cols
  }

  private lastCols = 80

  get columns(): number {
    return this.lastCols
  }

  async dispose(): Promise<void> {
    this.stopWatchdog()
    for (const w of this.waiters.splice(0)) {
      clearTimeout(w.timer)
      w.reject(new Error('transport disposed'))
    }
    const socket = this.socket
    this.socket = undefined
    if (socket !== undefined) {
      socket.removeAllListeners()
      socket.destroy()
    }
    this.setState('closed')
  }

  private async open(o: ConnectOptions): Promise<void> {
    // 重连/重复 connect 时必须先干掉旧 socket，否则会有两个 live socket 同时收包
    this.socket?.removeAllListeners()
    this.socket?.destroy()
    this.emitState('connecting')
    const socket = new Socket()
    this.socket = socket
    socket.setKeepAlive(true, 15_000)
    socket.setNoDelay(true)

    this.pendingTelnet = Buffer.alloc(0)
    this.decoder = createDecoder(this.opts.charset ?? 'utf-8')
    this.loginBuffer = ''

    // 常驻 error 监听：从创建起就接管 socket 的**所有**错误（含 ECONNRESET）。
    // 不能只在连接阶段用 once('error')——那样一旦连接被 reject，后续错误将无人接管，
    // Node 会抛未捕获异常（Electron 主进程直接弹 "Uncaught Exception" 崩溃框）。
    let connectReject: ((err: Error) => void) | undefined
    socket.on('error', (err) => {
      connectReject?.(err)
      connectReject = undefined
      this.failWaiters(err)
      this.emitState('error', { code: 'E_SOCKET', message: err.message })
    })

    await new Promise<void>((resolve, reject) => {
      const timeoutMs = o.timeoutMs ?? 15_000
      const timer = setTimeout(() => {
        socket.destroy()
        reject(new Error(`connect timeout after ${timeoutMs}ms`))
      }, timeoutMs)
      connectReject = (err) => {
        clearTimeout(timer)
        reject(err)
      }
      socket.once('connect', () => {
        clearTimeout(timer)
        connectReject = undefined
        resolve()
      })
      socket.connect(o.port, o.host)
    })

    socket.on('data', (chunk) => this.handleChunk(chunk))
    socket.on('close', () => {
      this.stopWatchdog()
      if (this.state === 'ready' || this.state === 'authenticating') {
        this.emitState('error', { code: 'E_DISCONNECTED', message: '连接已断开' })
      }
      this.failWaiters(new Error('连接已断开'))
    })

    this.emitState('authenticating')
    await this.login(o.credentials)
    this.emitState('ready')
    this.startWatchdog()
  }

  /** 让所有在途登录等待者立即失败（否则 socket 重置后要干等超时）。 */
  private failWaiters(err: Error): void {
    const waiters = this.waiters.splice(0)
    for (const w of waiters) {
      clearTimeout(w.timer)
      w.reject(err)
    }
  }

  private async login(creds: LoginCredentials): Promise<void> {
    const timeout = this.opts.loginTimeoutMs ?? 10_000
    try {
      for (const step of this.opts.profile.login) {
        await this.waitFor(new RegExp(step.expect, 'm'), timeout)
        const value = step.send === 'user' ? creds.user : step.send === 'password' ? creds.password : (step.literal ?? '')
        this.loginBuffer = ''
        this.socket?.write(`${value}\r\n`)
      }
      await this.waitFor(PROMPT_TAIL, timeout)
    } catch (err) {
      const msg = (err as Error).message
      // 区分"登录等待超时"与"连接被重置/断开"，后者要原样透出（不能伪装成 timeout）
      const message = msg.startsWith('waiting for') ? `login timeout: ${msg}` : msg
      const e: CotermError = { code: 'E_LOGIN', message }
      this.emitState('error', e)
      throw new Error(e.message)
    }
  }

  private waitFor(re: RegExp, timeoutMs: number): Promise<void> {
    if (re.test(this.loginBuffer)) return Promise.resolve()
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w.timer !== timer)
        reject(new Error(`waiting for ${re}`))
      }, timeoutMs)
      this.waiters.push({ re, resolve, reject, timer })
    })
  }

  private handleChunk(chunk: Buffer): void {
    this.watchdog?.noteActivity()
    const merged = this.pendingTelnet.length === 0 ? chunk : Buffer.concat([this.pendingTelnet, chunk])
    const parsed = parseTelnet(merged)
    this.pendingTelnet = parsed.pending
    if (parsed.negotiations.length > 0) {
      const reply = replyTo(parsed.negotiations)
      if (reply.length > 0) this.socket?.write(reply)
    }
    if (parsed.data.length === 0) return

    const text = this.decoder.write(parsed.data)
    if (this.state === 'authenticating' && text !== '') {
      this.loginBuffer += text
      const ready = this.waiters.filter((w) => w.re.test(this.loginBuffer))
      for (const w of ready) {
        clearTimeout(w.timer)
        w.resolve()
      }
      this.waiters = this.waiters.filter((w) => !ready.includes(w))
    }
    for (const cb of this.dataCbs) cb(parsed.data)
  }

  private startWatchdog(): void {
    const idleMs = this.opts.idleMs ?? 90_000
    this.watchdog = new IdleWatchdog({
      idleMs,
      clock: this.opts.clock,
      onStale: (ms) => {
        const sid = this.opts.sessionId ?? ''
        this.opts.bus.emit({ type: 'transport.suspectStale', traceId: sid === '' ? 'session' : sid, sessionId: sid, idleMs: ms })
        for (const cb of this.staleCbs) cb(ms)
      },
    })
    this.watchdogTimer = setInterval(() => this.watchdog?.tick(), Math.min(5000, idleMs))
    // 不阻止进程退出（测试里也不会挂住）
    this.watchdogTimer.unref?.()
  }

  private stopWatchdog(): void {
    if (this.watchdogTimer !== undefined) clearInterval(this.watchdogTimer)
    this.watchdogTimer = undefined
    this.watchdog?.stop()
  }

  private emitState(s: TransportState, err?: CotermError): void {
    this.setState(s)
    const sid = this.opts.sessionId ?? ''
    this.opts.bus.emit({ type: 'transport.state', traceId: sid === '' ? 'session' : sid, sessionId: sid, state: s })
    if (s === 'error' && err !== undefined) {
      const sid = this.opts.sessionId ?? ''
      this.opts.bus.emit({ type: 'transport.error', traceId: sid === '' ? 'session' : sid, sessionId: sid, code: err.code, message: err.message })
    }
    for (const cb of this.stateCbs) cb(s, err)
  }

  private setState(s: TransportState): void {
    this.state = s
  }
}
