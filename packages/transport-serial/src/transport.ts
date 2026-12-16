import { execFileSync } from 'node:child_process'
import { constants, openSync } from 'node:fs'
import { Socket } from 'node:net'
import type { EventBus } from '@coterm/core/obs/events'
import type { CotermError, TransportState } from '@coterm/core/transcript/types'

/** 底层字节流（默认 tty；测试可注入假流）。 */
export interface SerialStream {
  write(data: string | Uint8Array): boolean
  on(event: 'data', cb: (c: Buffer) => void): void
  on(event: 'error', cb: (e: Error) => void): void
  on(event: 'close', cb: () => void): void
  destroy(): void
  pause?(): void
  resume?(): void
}

export interface SerialTransportOptions {
  bus: EventBus
  sessionId?: string
  /** 打开底层字节流；缺省用 Linux tty（stty 配置 + net.Socket 包装 fd）。 */
  openStream?: (path: string, baudRate: number) => Promise<SerialStream>
}

/** 串口连接参数：复用 host=设备路径、port=波特率（与其它传输统一形状）。 */
export interface SerialConnectOptions {
  host: string
  port: number
  credentials?: { user: string; password: string }
  trustHostKey?: boolean
  timeoutMs?: number
}

function defaultOpenStream(path: string, baudRate: number): Promise<SerialStream> {
  try {
    // 8N1、无流控、raw、不回显
    execFileSync('stty', ['-F', path, String(baudRate), 'cs8', '-cstopb', '-parenb', '-crtscts', 'raw', '-echo'], { stdio: 'ignore' })
  } catch (err) {
    return Promise.reject(new Error(`配置串口失败（stty ${path} ${baudRate}）：${(err as Error).message}`))
  }
  try {
    const fd = openSync(path, constants.O_RDWR | constants.O_NOCTTY)
    const socket = new Socket({ fd, readable: true, writable: true })
    return Promise.resolve(socket as unknown as SerialStream)
  } catch (err) {
    return Promise.reject(new Error(`打开串口失败（${path}）：${(err as Error).message}`))
  }
}

/**
 * 串口传输（Console 口）。Linux 目标：用 `stty` 配置 8N1 + `net.Socket` 包装 tty fd，
 * **不引入原生 npm 依赖**。无登录握手（串口 Console 直接是设备提示符）。
 */
export class SerialTransport {
  private readonly o: SerialTransportOptions
  private stream: SerialStream | undefined
  private state: TransportState = 'closed'
  private readonly dataCbs = new Set<(chunk: Buffer) => void>()
  private readonly stateCbs = new Set<(s: TransportState, err?: CotermError) => void>()
  private readonly staleCbs = new Set<(idleMs: number) => void>()

  constructor(o: SerialTransportOptions) {
    this.o = o
  }

  onData(cb: (chunk: Buffer) => void): () => void {
    this.dataCbs.add(cb)
    return () => {
      this.dataCbs.delete(cb)
    }
  }

  onState(cb: (s: TransportState, err?: CotermError) => void): () => void {
    this.stateCbs.add(cb)
    return () => {
      this.stateCbs.delete(cb)
    }
  }

  onStale(cb: (idleMs: number) => void): () => void {
    this.staleCbs.add(cb)
    return () => {
      this.staleCbs.delete(cb)
    }
  }

  /** 串口不做"命令等待"看门狗（无固定提示符语义）。 */
  markCommandSent(): void {}
  markCommandDone(): void {}

  async connect(o: SerialConnectOptions): Promise<void> {
    this.emit('connecting')
    const baud = Number.isFinite(o.port) && o.port > 0 ? o.port : 9600
    try {
      this.stream = await (this.o.openStream ?? defaultOpenStream)(o.host, baud)
    } catch (err) {
      this.emit('error', { code: 'E_SERIAL', message: (err as Error).message })
      throw err
    }
    this.stream.on('data', (c) => {
      for (const cb of this.dataCbs) cb(c)
    })
    this.stream.on('error', (e) => this.emit('error', { code: 'E_SERIAL', message: e.message }))
    this.stream.on('close', () => this.emit('closed'))
    this.emit('ready')
  }

  write(data: string): void {
    this.stream?.write(data)
  }

  setPaused(paused: boolean): void {
    if (paused) this.stream?.pause?.()
    else this.stream?.resume?.()
  }

  resize(): void {
    // 串口无窗口尺寸协商
  }

  async dispose(): Promise<void> {
    const stream = this.stream
    this.stream = undefined
    if (stream !== undefined) stream.destroy()
    this.emit('closed')
  }

  get currentState(): TransportState {
    return this.state
  }

  private emit(s: TransportState, err?: CotermError): void {
    // destroy() 与 dispose() 都可能触发 closed，去重避免 UI 收到重复状态
    if (s === 'closed' && this.state === 'closed') return
    this.state = s
    const sid = this.o.sessionId ?? ''
    this.o.bus.emit({ type: 'transport.state', traceId: sid === '' ? 'session' : sid, sessionId: sid, state: s })
    if (s === 'error' && err !== undefined) {
      this.o.bus.emit({ type: 'transport.error', traceId: sid === '' ? 'session' : sid, sessionId: sid, code: err.code, message: err.message })
    }
    for (const cb of this.stateCbs) cb(s, err)
  }
}
