import { randomUUID } from 'node:crypto'
import { matchesPrompt, type DeviceProfile } from '../device/profile.js'
import type { EventBus, Origin } from '../obs/events.js'
import type { Metrics } from '../obs/metrics.js'
import type { Actor, TranscriptLine } from '../transcript/types.js'

export interface CommandResult {
  cmdId: string
  command: string
  startedAt: number
  endedAt: number
  lines: TranscriptLine[]
  errorCode?: string
  timedOut: boolean
}

export interface ExecutorIo {
  write(data: string): void
  onLine(cb: (line: TranscriptLine) => void): () => void
}

export interface CommandExecutorOptions {
  io: ExecutorIo
  bus: EventBus
  metrics: Metrics
  profile: DeviceProfile
  defaultTimeoutMs?: number
  /** 超时后等待设备吐出剩余输出的上限；超时仍未等到提示符就强制放行队列。 */
  drainTimeoutMs?: number
  /** 会话 id：写进事件流，保证 traceId/sessionId 可关联（spec §12.1）。 */
  sessionId?: string
  now?: () => number
}

interface Pending {
  cmdId: string
  command: string
  origin: Origin
  actor?: Actor
  startedAt: number
  lines: TranscriptLine[]
  errorCode?: string
  resolve: (r: CommandResult) => void
  timer: ReturnType<typeof setTimeout>
}

const ERROR_CODE = /%Error\s+(\d{6})/

/**
 * 设备写入的唯一出口（spec §7 / §12.2）。
 *
 * 三件事只有它能做：
 * 1. 发命令并等到提示符，形成一条可审计的 `CommandResult`；
 * 2. 区分"命令的输出"与"设备主动推送的行"——后者绝不归属任何命令
 *    （spec Review Focus 3），否则历史会话里会出现幽灵命令；
 * 3. 发事件、记指标，供后续 agent 与排障使用。
 */
export class CommandExecutor {
  private readonly io: ExecutorIo
  private readonly bus: EventBus
  private readonly metrics: Metrics
  private profile: DeviceProfile
  private readonly defaultTimeoutMs: number
  private readonly drainTimeoutMs: number
  private readonly sessionId: string
  private drainTimer: ReturnType<typeof setTimeout> | undefined
  /** 用户在终端里敲的命令（原始按键已由界面直接发出，这里只做审计与归属）。 */
  private inputCmd: { cmdId: string; command: string } | undefined
  private readonly now: () => number
  private pending: Pending | undefined
  /** 上一条命令超时后：设备仍在吐它的输出，必须先排水到下一个提示符再放行队列。 */
  private draining = false
  private readonly queue: Array<() => void> = []
  private readonly unsolicited = new Set<(line: TranscriptLine) => void>()
  private readonly offLine: () => void

  constructor(o: CommandExecutorOptions) {
    this.io = o.io
    this.bus = o.bus
    this.metrics = o.metrics
    this.profile = o.profile
    this.defaultTimeoutMs = o.defaultTimeoutMs ?? 30_000
    this.drainTimeoutMs = o.drainTimeoutMs ?? 30_000
    this.sessionId = o.sessionId ?? ''
    this.now = o.now ?? Date.now
    this.offLine = this.io.onLine((line) => this.onLine(line))
  }

  /** 连上后按 banner 识别出真厂牌时切换档案（提示符族/错误格式随之变化）。 */
  setProfile(profile: DeviceProfile): void {
    this.profile = profile
  }

  /**
   * 提示符到达（但没有换行，因此不会产生行）。
   *
   * 单一写入者原则：提示符只用来判定"命令结束"，不再作为一行提交，
   * 否则同一内容会被"提交"和"渲染合并"写两次（连敲回车错位的根因）。
   */
  notifyPrompt(): void {
    this.inputCmd = undefined
    if (this.pending !== undefined) this.finish({ timedOut: false })
  }

  /** 当前在等的命令（供行分类判断"这一行是不是命令回显"）。 */
  get currentCommand(): string | undefined {
    return this.pending?.command
  }

  /** 用户正在敲/刚敲完的命令（不含自动化命令）。 */
  get inputCommand(): string | undefined {
    return this.inputCmd?.command
  }

  get inputCmdId(): string | undefined {
    return this.inputCmd?.cmdId
  }

  /** 当前在等结果的命令 id（自动化/Agent 下发的命令）。 */
  get currentCmdId(): string | undefined {
    return this.pending?.cmdId
  }

  /** 当前命令的操作者（Agent 命令才有）。 */
  get currentActor(): Actor | undefined {
    return this.pending?.actor
  }

  /**
   * 登记一条"用户手工输入"的命令用于审计与行归属。
   *
   * 注意：**不写设备**——按键已经由界面逐字符发出去了，这里再写一遍就是重复执行。
   */
  submitInput(command: string, origin: Origin = 'user'): { cmdId: string } {
    const cmdId = randomUUID()
    this.inputCmd = { cmdId, command }
    this.bus.emit({ type: 'command.sent', traceId: cmdId, sessionId: this.sessionId, cmdId, command, origin, t: this.now() })
    this.metrics.inc('command.input')
    return { cmdId }
  }

  dispose(): void {
    this.offLine()
    if (this.drainTimer !== undefined) clearTimeout(this.drainTimer)
    // 队列里是"启动器"闭包：调用它等于把命令发出去。dispose 时只能丢弃，
    // 并且必须把在途 Promise settle 掉，否则 IPC 调用方会永久挂起。
    this.queue.length = 0
    const pending = this.pending
    this.pending = undefined
    if (pending !== undefined) {
      clearTimeout(pending.timer)
      pending.resolve({
        cmdId: pending.cmdId,
        command: pending.command,
        startedAt: pending.startedAt,
        endedAt: this.now(),
        lines: pending.lines,
        timedOut: true,
        ...(pending.errorCode === undefined ? {} : { errorCode: pending.errorCode }),
      })
      this.bus.emit({ type: 'transport.error', traceId: pending.cmdId, sessionId: this.sessionId, code: 'E_DISPOSED', message: '会话已关闭' })
    }
  }

  onUnsolicitedLine(cb: (line: TranscriptLine) => void): () => void {
    this.unsolicited.add(cb)
    return () => {
      this.unsolicited.delete(cb)
    }
  }

  send(command: string, opts: { origin: Origin; timeoutMs?: number; actor?: Actor }): Promise<CommandResult> {
    return new Promise<CommandResult>((resolve) => {
      const run = (): void => {
        const cmdId = randomUUID()
        const startedAt = this.now()
        const timeoutMs = opts.timeoutMs ?? this.defaultTimeoutMs

        const timer = setTimeout(() => this.finish({ timedOut: true }), timeoutMs)
        this.pending = { cmdId, command, origin: opts.origin, startedAt, lines: [], resolve, timer, ...(opts.actor === undefined ? {} : { actor: opts.actor }) }

        this.bus.emit({
          type: 'command.sent',
          traceId: cmdId,
          sessionId: this.sessionId,
          cmdId,
          command,
          origin: opts.origin,
          ...(opts.actor === undefined ? {} : { actor: opts.actor }),
          t: startedAt,
        })
        this.metrics.inc('command.count')
        this.io.write(`${command}\r\n`)
      }

      if (this.pending === undefined) run()
      else this.queue.push(run)
    })
  }

  sendRaw(data: string, origin: Origin): void {
    this.metrics.inc(`command.raw.${origin}`)
    this.io.write(data)
  }

  private onLine(line: TranscriptLine): void {
    if (this.draining) {
      // 排水期：这些行属于超时的那条命令，绝不能算到下一条头上（会污染落盘的命令边界）
      for (const cb of this.unsolicited) cb({ ...line })
      if (line.kind === 'prompt' || matchesPrompt(line.text, this.profile)) {
        this.draining = false
        if (this.drainTimer !== undefined) clearTimeout(this.drainTimer)
        const next = this.queue.shift()
        next?.()
      }
      return
    }

    const isPrompt = line.kind === 'prompt' || matchesPrompt(line.text, this.profile)
    if (isPrompt) this.inputCmd = undefined

    const pending = this.pending
    if (pending === undefined) {
      for (const cb of this.unsolicited) cb(line)
      return
    }

    // 异步告警不属于当前命令：不能算进它的输出，否则审计/落盘的命令边界会错
    if (line.kind === 'system') {
      for (const cb of this.unsolicited) cb({ ...line })
      return
    }
    const attributed: TranscriptLine = { ...line, cmdId: pending.cmdId, ...(pending.actor === undefined ? {} : { actor: pending.actor }) }
    pending.lines.push(attributed)

    if (line.kind === 'error' || pending.errorCode === undefined) {
      const match = ERROR_CODE.exec(line.text)
      if (match?.[1] !== undefined) pending.errorCode = match[1]
    }

    if (isPrompt) this.finish({ timedOut: false })
  }

  private finish(o: { timedOut: boolean }): void {
    const pending = this.pending
    if (pending === undefined) return
    this.pending = undefined
    clearTimeout(pending.timer)

    const endedAt = this.now()
    const ms = endedAt - pending.startedAt
    this.metrics.observe('command.ms', ms)
    this.bus.emit({
      type: 'command.done',
      traceId: pending.cmdId,
      cmdId: pending.cmdId,
      ms,
      timedOut: o.timedOut,
      ...(pending.errorCode === undefined ? {} : { errorCode: pending.errorCode }),
    })
    if (o.timedOut) {
      this.bus.emit({
        type: 'transport.error',
        traceId: pending.cmdId,
        sessionId: this.sessionId,
        code: 'E_TIMEOUT',
        message: `命令超时：${pending.command}`,
      })
    }

    const result: CommandResult = {
      cmdId: pending.cmdId,
      command: pending.command,
      startedAt: pending.startedAt,
      endedAt,
      lines: pending.lines,
      timedOut: o.timedOut,
      ...(pending.errorCode === undefined ? {} : { errorCode: pending.errorCode }),
    }
    pending.resolve(result)
    if (o.timedOut) {
      // 超时不代表设备停了：等它把剩余输出吐完（出现提示符）再放行下一条
      this.draining = true
      if (this.drainTimer !== undefined) clearTimeout(this.drainTimer)
      this.drainTimer = setTimeout(() => {
        this.draining = false
        const next = this.queue.shift()
        next?.()
      }, this.drainTimeoutMs)
      return
    }
    const next = this.queue.shift()
    next?.()
  }
}
