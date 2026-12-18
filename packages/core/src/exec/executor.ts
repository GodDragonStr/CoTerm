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
  cancelled?: boolean
}

export type CommandTaskStatus = 'queued' | 'running' | 'ok' | 'timeout' | 'cancelled'

export interface CommandTaskSnapshot {
  cmdId: string
  sessionId: string
  command: string
  origin: Origin
  actor?: Actor
  status: CommandTaskStatus
  startedAt: number
  elapsedMs: number
  lineCount: number
  lastLine?: string
  output: string
  errorCode?: string
}

export interface StartCommandHandle {
  cmdId: string
  done: Promise<CommandResult>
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
  /** 长命令进度事件周期（毫秒）；0 关闭周期心跳。 */
  progressIntervalMs?: number
  /** 会话 id：写进事件流，保证 traceId/sessionId 可关联（spec §12.1）。 */
  sessionId?: string
  now?: () => number
}

interface Task {
  cmdId: string
  command: string
  origin: Origin
  actor?: Actor
  status: CommandTaskStatus
  createdAt: number
  startedAt?: number
  endedAt?: number
  timeoutMs?: number
  lines: TranscriptLine[]
  errorCode?: string
  output?: string
  timer?: ReturnType<typeof setTimeout>
  progressTimer?: ReturnType<typeof setInterval>
  resolve: (r: CommandResult) => void
  done: Promise<CommandResult>
}

const ERROR_CODE = /%Error\s+(\d{6})/
const TASK_HISTORY_LIMIT = 50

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
  private readonly progressIntervalMs: number
  private readonly sessionId: string
  private drainTimer: ReturnType<typeof setTimeout> | undefined
  /** 用户在终端里敲的命令（原始按键已由界面直接发出，这里只做审计与归属）。 */
  private inputCmd: { cmdId: string; command: string } | undefined
  private readonly now: () => number
  private pending: Task | undefined
  /** 上一条命令超时后：设备仍在吐它的输出，必须先排水到下一个提示符再放行队列。 */
  private draining = false
  private readonly queue: Task[] = []
  private readonly tasks = new Map<string, Task>()
  private readonly finishedOrder: string[] = []
  private readonly unsolicited = new Set<(line: TranscriptLine) => void>()
  private readonly offLine: () => void

  constructor(o: CommandExecutorOptions) {
    this.io = o.io
    this.bus = o.bus
    this.metrics = o.metrics
    this.profile = o.profile
    this.defaultTimeoutMs = o.defaultTimeoutMs ?? 30_000
    this.drainTimeoutMs = o.drainTimeoutMs ?? 30_000
    this.progressIntervalMs = o.progressIntervalMs ?? 1000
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
    // 在途与排队命令都必须 settle，否则 IPC/MCP 调用方会永久挂起。
    const active = this.pending
    this.pending = undefined
    if (active !== undefined) {
      this.clearTaskTimers(active)
      const endedAt = this.now()
      this.settleTask(active, { timedOut: true, endedAt })
      this.bus.emit({ type: 'transport.error', traceId: active.cmdId, sessionId: this.sessionId, code: 'E_DISPOSED', message: '会话已关闭' })
    }
    while (this.queue.length > 0) {
      const queued = this.queue.shift()
      if (queued === undefined) break
      const endedAt = this.now()
      this.settleTask(queued, { timedOut: true, endedAt })
      this.bus.emit({ type: 'transport.error', traceId: queued.cmdId, sessionId: this.sessionId, code: 'E_DISPOSED', message: '会话已关闭' })
    }
  }

  onUnsolicitedLine(cb: (line: TranscriptLine) => void): () => void {
    this.unsolicited.add(cb)
    return () => {
      this.unsolicited.delete(cb)
    }
  }

  start(command: string, opts: { origin: Origin; timeoutMs?: number; actor?: Actor }): StartCommandHandle {
    const cmdId = randomUUID()
    let resolve!: (r: CommandResult) => void
    const done = new Promise<CommandResult>((res) => {
      resolve = res
    })
    const task: Task = {
      cmdId,
      command,
      origin: opts.origin,
      status: 'queued',
      createdAt: this.now(),
      lines: [],
      resolve,
      done,
      ...(opts.actor === undefined ? {} : { actor: opts.actor }),
      ...(opts.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs }),
    }
    this.tasks.set(cmdId, task)
    if (this.pending === undefined && !this.draining) this.begin(task)
    else this.queue.push(task)
    return { cmdId, done }
  }

  send(command: string, opts: { origin: Origin; timeoutMs?: number; actor?: Actor }): Promise<CommandResult> {
    return this.start(command, opts).done
  }

  sendRaw(data: string, origin: Origin): void {
    this.metrics.inc(`command.raw.${origin}`)
    this.io.write(data)
  }

  snapshot(cmdId: string): CommandTaskSnapshot | undefined {
    const task = this.tasks.get(cmdId)
    if (task === undefined) return undefined
    return this.snapshotOf(task)
  }

  async wait(cmdId: string, timeoutMs = 20_000): Promise<CommandTaskSnapshot | undefined> {
    const task = this.tasks.get(cmdId)
    if (task === undefined) return undefined
    if (timeoutMs <= 0 || (task.status !== 'queued' && task.status !== 'running')) return this.snapshotOf(task)
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      task.done.then(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs)
      }),
    ])
    if (timer !== undefined) clearTimeout(timer)
    return this.snapshotOf(task)
  }

  cancel(cmdId: string): boolean {
    const task = this.tasks.get(cmdId)
    if (task === undefined) return false
    if (task.status === 'queued') {
      const idx = this.queue.indexOf(task)
      if (idx < 0) return false
      this.queue.splice(idx, 1)
      const now = this.now()
      this.settleTask(task, { timedOut: false, cancelled: true, endedAt: now, emitDone: true })
      return true
    }
    if (task.status !== 'running' || this.pending !== task) return false
    this.io.write('\x03')
    this.finish({ timedOut: false, cancelled: true })
    return true
  }

  private begin(task: Task): void {
    const startedAt = this.now()
    task.startedAt = startedAt
    task.status = 'running'
    this.pending = task
    const timeoutMs = task.timeoutMs ?? this.defaultTimeoutMs
    if (timeoutMs > 0) {
      task.timer = setTimeout(() => this.finish({ timedOut: true }), timeoutMs)
    }
    if (this.progressIntervalMs > 0) {
      task.progressTimer = setInterval(() => this.emitProgress(task), this.progressIntervalMs)
    }
    this.bus.emit({
      type: 'command.sent',
      traceId: task.cmdId,
      sessionId: this.sessionId,
      cmdId: task.cmdId,
      command: task.command,
      origin: task.origin,
      ...(task.actor === undefined ? {} : { actor: task.actor }),
      t: startedAt,
    })
    this.metrics.inc('command.count')
    this.io.write(`${task.command}\r\n`)
  }

  private emitProgress(task: Task): void {
    if (this.pending !== task || task.startedAt === undefined) return
    const now = this.now()
    const last = task.lines.length > 0 ? task.lines[task.lines.length - 1]?.text : undefined
    this.bus.emit({
      type: 'command.progress',
      traceId: task.cmdId,
      sessionId: this.sessionId,
      cmdId: task.cmdId,
      command: task.command,
      origin: task.origin,
      ...(task.actor === undefined ? {} : { actor: task.actor }),
      elapsedMs: Math.max(0, now - task.startedAt),
      lineCount: task.lines.length,
      ...(last === undefined ? {} : { lastLine: last.slice(-200) }),
      t: now,
    })
  }

  private onLine(line: TranscriptLine): void {
    if (this.draining) {
      // 排水期：这些行属于超时的那条命令，绝不能算到下一条头上（会污染落盘的命令边界）
      for (const cb of this.unsolicited) cb({ ...line })
      if (line.kind === 'prompt' || matchesPrompt(line.text, this.profile)) {
        this.draining = false
        if (this.drainTimer !== undefined) clearTimeout(this.drainTimer)
        this.startNext()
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

  private finish(o: { timedOut: boolean; cancelled?: boolean }): void {
    const pending = this.pending
    if (pending === undefined) return
    this.pending = undefined
    const endedAt = this.now()
    const cancelled = o.cancelled === true
    this.settleTask(pending, { timedOut: o.timedOut, cancelled, endedAt, emitDone: true })

    if (o.timedOut || cancelled) {
      // 超时/取消不代表设备停了：等它把剩余输出吐完（出现提示符）再放行下一条
      this.draining = true
      if (this.drainTimer !== undefined) clearTimeout(this.drainTimer)
      this.drainTimer = setTimeout(() => {
        this.draining = false
        this.startNext()
      }, this.drainTimeoutMs)
      return
    }
    this.startNext()
  }

  private settleTask(
    task: Task,
    o: { timedOut: boolean; cancelled?: boolean; endedAt: number; emitDone?: boolean },
  ): void {
    this.clearTaskTimers(task)
    const endedAt = o.endedAt
    const startedAt = task.startedAt ?? endedAt
    const ms = Math.max(0, endedAt - startedAt)
    const cancelled = o.cancelled === true
    task.status = cancelled ? 'cancelled' : o.timedOut ? 'timeout' : 'ok'
    task.endedAt = endedAt
    task.output = task.lines.map((l) => l.text).join('\n')

    if (o.emitDone === true) {
      this.metrics.observe('command.ms', ms)
      const last = task.lines.length > 0 ? task.lines[task.lines.length - 1]?.text : undefined
      this.bus.emit({
        type: 'command.done',
        traceId: task.cmdId,
        cmdId: task.cmdId,
        ms,
        timedOut: o.timedOut,
        ...(cancelled ? { cancelled: true } : {}),
        ...(task.errorCode === undefined ? {} : { errorCode: task.errorCode }),
        sessionId: this.sessionId,
        command: task.command,
        origin: task.origin,
        ...(task.actor === undefined ? {} : { actor: task.actor }),
        lineCount: task.lines.length,
        ...(last === undefined ? {} : { lastLine: last.slice(-200) }),
      })
    }
    if (o.timedOut) {
      this.bus.emit({
        type: 'transport.error',
        traceId: task.cmdId,
        sessionId: this.sessionId,
        code: 'E_TIMEOUT',
        message: `命令超时：${task.command}`,
      })
    }

    const result: CommandResult = {
      cmdId: task.cmdId,
      command: task.command,
      startedAt,
      endedAt,
      lines: task.lines,
      timedOut: o.timedOut,
      ...(cancelled ? { cancelled: true } : {}),
      ...(task.errorCode === undefined ? {} : { errorCode: task.errorCode }),
    }
    if (o.emitDone !== true) {
      this.metrics.observe('command.ms', ms)
    }
    task.resolve(result)

    this.finishedOrder.push(task.cmdId)
    while (this.finishedOrder.length > TASK_HISTORY_LIMIT) {
      const old = this.finishedOrder.shift()
      if (old === undefined) break
      const record = this.tasks.get(old)
      if (record !== undefined && record.status !== 'queued' && record.status !== 'running') this.tasks.delete(old)
    }
  }

  private clearTaskTimers(task: Task): void {
    if (task.timer !== undefined) {
      clearTimeout(task.timer)
      delete task.timer
    }
    if (task.progressTimer !== undefined) {
      clearInterval(task.progressTimer)
      delete task.progressTimer
    }
  }

  private startNext(): void {
    if (this.pending !== undefined || this.draining) return
    const next = this.queue.shift()
    if (next !== undefined) this.begin(next)
  }

  private snapshotOf(task: Task): CommandTaskSnapshot {
    const now = this.now()
    const startedAt = task.startedAt ?? 0
    const elapsedMs = task.startedAt === undefined ? 0 : Math.max(0, (task.endedAt ?? now) - task.startedAt)
    const last = task.lines.length > 0 ? task.lines[task.lines.length - 1]?.text : undefined
    return {
      cmdId: task.cmdId,
      sessionId: this.sessionId,
      command: task.command,
      origin: task.origin,
      ...(task.actor === undefined ? {} : { actor: task.actor }),
      status: task.status,
      startedAt,
      elapsedMs,
      lineCount: task.lines.length,
      ...(last === undefined ? {} : { lastLine: last.slice(-200) }),
      output: task.output ?? task.lines.map((l) => l.text).join('\n'),
      ...(task.errorCode === undefined ? {} : { errorCode: task.errorCode }),
    }
  }
}
