import { randomUUID } from 'node:crypto'
import { matchesPrompt, type DeviceProfile } from '@coterm/core/device/profile'
import { detectProfile } from '@coterm/core/device/detect'
import type { Charset } from '@coterm/core/transcript/charset'
import { createByteTranscoder, type ByteTranscoder } from '@coterm/core/transcript/transcode'
import { createLineSplitter } from '@coterm/core/transcript/splitter'
import { applyWrapLookahead, classifyLine } from '@coterm/core/transcript/classify'
import type { Actor, HighlightSpan, TranscriptLine, TransportState } from '@coterm/core/transcript/types'
import { CommandExecutor, type CommandTaskSnapshot } from '@coterm/core/exec/executor'
import { LineRing } from '@coterm/core/transcript/ring'
import { PAGING_MARKER } from '@coterm/core/device/paging'
import type { EventBus } from '@coterm/core/obs/events'
import type { Metrics } from '@coterm/core/obs/metrics'
import { CommandPolicy } from '@coterm/core/safety/policy'
import type { SftpSession } from '@coterm/transport-ssh'
import { ApprovalQueue } from './approval.js'

/** 会话需要的传输能力子集（便于用假传输做单测）。 */
export interface TransportLike {
  connect(o: {
    host: string
    port: number
    credentials: { user: string; password: string; privateKey?: string | Buffer; passphrase?: string }
    trustHostKey?: boolean
  }): Promise<void>
  write(data: string): void
  onData(cb: (chunk: Buffer) => void): () => void
  onState(cb: (s: TransportState) => void): () => void
  /** 终端尺寸变化透传给传输层（PTY/SSH 需要）；设备宽度仍走 widthCmd。 */
  resize?(cols: number, rows: number): void
  /** 背压流控：暂停/恢复数据读取。 */
  setPaused?(paused: boolean): void
  dispose(): Promise<void>
  markCommandDone?(): void
  markCommandSent?(): void
  onStale?(cb: (idleMs: number) => void): () => void
}

export interface SessionRecorderLike {
  appendChunk(chunk: Buffer, t: number): void
  appendLines(lines: TranscriptLine[]): void
  close(reason: string): Promise<void>
}

export interface DeviceSessionOptions {
  /** 会话 id；不传则自动生成（与传输层共用同一个，保证事件可关联）。 */
  id?: string
  transport: TransportLike
  profile: DeviceProfile
  bus: EventBus
  metrics: Metrics
  cols?: number
  charset?: Charset
  now?: () => number
  /** 会话记录器（落盘）；缺省则不记录。 */
  recorder?: SessionRecorderLike
  /**
   * 退格键发送什么：'bs' 发 0x08（\b，老设备/VRP 常用），'del' 发 0x7f。
   * 路由器普遍不认 0x7f，默认 'bs'。
   */
  backspace?: 'bs' | 'del'
  /**
   * 输入映射模式：
   * - `device`（默认）：网络设备终端——吞掉 Home/End/组合键等 CSI、Delete 当退格，
   *   避免把 PC 键序列灌进不认识它们的设备；
   * - `raw`：真实 shell（SSH 连 Linux/bash）——按键原样透传，保留 Home/End/Delete/组合键，
   *   退格亦不改写（bash 认 0x7f）。
   */
  inputMode?: 'device' | 'raw'
  /** 仅 `device` 模式：是否透传方向键（关掉则连同方向键一起剥离）。 */
  sendArrows?: boolean
  /** 高亮规则匹配（插件宿主的本地快路径）；缺省则不高亮。 */
  highlighter?: (line: { text: string; kind: string }) => HighlightSpan[]
  /** 危险命令策略；缺省用默认名单。 */
  policy?: CommandPolicy
  /** 审批队列；缺省新建（默认 60s 超时自动拒绝）。 */
  approvals?: ApprovalQueue
}

/**
 * 一条会话的完整数据通路：
 *
 * 传输 ──bytes──▶ 切行 ──▶ 分类 ──▶ 折行回填 ──▶ 命令执行器 / 分页驱动器 / 渲染层
 *
 * 这里刻意把"分类"放在执行器之前：执行器需要知道哪一行是命令回显
 * （用 `currentCommand` 判定），分页驱动器需要知道哪一行是分页标记。
 */
export class DeviceSession {
  readonly id: string
  private readonly o: DeviceSessionOptions
  private readonly splitter: ReturnType<typeof createLineSplitter>
  private readonly executor: CommandExecutor
  private readonly lineSubs = new Set<(line: TranscriptLine) => void>()
  private readonly uiSubs = new Set<(lines: TranscriptLine[]) => void>()
  private readonly stateSubs = new Set<(s: TransportState) => void>()
  private readonly staleSubs = new Set<(idleMs: number) => void>()
  private readonly partialSubs = new Set<(text: string, spans: HighlightSpan[]) => void>()
  private lastPartial = ''
  private readonly history = new LineRing(2000)
  private readonly policy: CommandPolicy
  readonly approvals: ApprovalQueue
  private readonly transcoder: ByteTranscoder
  private readonly rawSubs = new Set<(chunk: Buffer) => void>()
  /** 原始字节回放缓冲：晚订阅的渲染层也要看到已发生的 banner/提示符。 */
  private rawHistory: Buffer[] = []
  private rawHistoryBytes = 0
  private staleFlag = false
  private inputBuffer = ''
  private profile: DeviceProfile
  private bannerLines: string[] = []
  private cols: number
  private seenPrompt = false

  constructor(o: DeviceSessionOptions) {
    this.o = o
    this.id = o.id ?? randomUUID()
    this.cols = o.cols ?? 80
    this.profile = o.profile
    // 入口按会话字符集增量转成 UTF-8；utf-8 为恒等透传，保持既有"纯字节"链路不变。
    // 下游（录制/屏幕/切行）统一按 UTF-8 处理，因此切行器固定用 utf-8 解码。
    this.transcoder = createByteTranscoder(o.charset ?? 'utf-8')
    this.splitter = createLineSplitter({ cols: this.cols, charset: 'utf-8', startLine: 1 })
    this.policy = o.policy ?? new CommandPolicy()
    this.approvals = o.approvals ?? new ApprovalQueue()

    this.executor = new CommandExecutor({
      io: {
        write: (data) => {
          this.o.transport.markCommandSent?.()
          this.o.transport.write(data)
        },
        onLine: (cb) => {
          this.lineSubs.add(cb)
          return () => this.lineSubs.delete(cb)
        },
      },
      bus: o.bus,
      metrics: o.metrics,
      profile: o.profile,
      sessionId: this.id,
    })

    o.transport.onData((chunk) => this.onChunk(chunk))
    o.transport.onStale?.((idleMs) => {
      this.staleFlag = true
      for (const cb of this.staleSubs) cb(idleMs)
    })
    o.transport.onState((s) => {
      for (const cb of this.stateSubs) cb(s)
    })
  }

  /** 登录 banner 文本（供厂牌识别）。 */
  get bannerText(): string {
    return this.bannerLines.join('\n')
  }

  /** 切换设备档案（认出厂牌后调用）。 */
  setProfile(profile: DeviceProfile): void {
    this.profile = profile
    this.executor.setProfile(profile)
  }

  get deviceProfile(): DeviceProfile {
    return this.profile
  }

  get commandExecutor(): CommandExecutor {
    return this.executor
  }

  async start(o: {
    host: string
    port: number
    user: string
    password: string
    privateKey?: string | Buffer
    passphrase?: string
    trustHostKey?: boolean
  }): Promise<void> {
    await this.o.transport.connect({
      host: o.host,
      port: o.port,
      credentials: {
        user: o.user,
        password: o.password,
        ...(o.privateKey === undefined ? {} : { privateKey: o.privateKey }),
        ...(o.passphrase === undefined ? {} : { passphrase: o.passphrase }),
      },
      ...(o.trustHostKey === undefined ? {} : { trustHostKey: o.trustHostKey }),
    })
  }

  write(data: string): void {
    // raw 模式（SSH 真实 shell）：不做 CSI 剥离，但**退格仍按会话选项归一**（screen/bash 常需 ^H）。
    const mapped = this.o.inputMode === 'raw' ? this.applyBackspace(data) : this.mapInput(data)
    this.executor.sendRaw(mapped, 'user')
    this.trackInput(mapped)
  }

  /**
   * 按键映射：路由器终端不认 PC 的 Delete/部分 CSI 序列，发过去只会变成乱码。
   *
   * - Backspace：按配置发 0x08（默认）或 0x7f——这是"退格无效"的根因
   * - Delete（ESC[3~）：当退格处理（老设备没有"删除光标处字符"的概念）
   * - 普通方向键（ESC[A/B/C/D）：原地透传，供设备做历史命令/行内编辑
   * - 其余 CSI（Home/End/组合键等）：丢弃，避免污染设备输入行
   */
  private mapInput(data: string): string {
    const ESC = String.fromCharCode(27)
    const CSI = new RegExp(`${ESC}\\[[0-9;]*[A-Za-z~]`, 'g')
    const DELETE_KEY = `${ESC}[3~`
    const ARROW = new RegExp(`^${ESC}\\[[ABCD]$`)
    const DEL = String.fromCharCode(0x7f)
    const sendArrows = this.o.sendArrows !== false
    // 逐段处理 CSI 并**保持输入顺序**（历史实现把方向键挪到最前，会打乱整段输入）：
    // - 普通方向键（ESC[A/B/C/D）按 sendArrows 决定透传或剥离
    // - Delete（ESC[3~）当退格处理（老设备没有"删除光标处字符"的概念）
    // - 其余 CSI 序列丢弃，避免污染设备输入行
    const out = data.replace(CSI, (m) => {
      if (m === DELETE_KEY) return DEL
      if (ARROW.test(m)) return sendArrows ? m : ''
      return ''
    })
    // 路由器不认 0x7f，默认改发 0x08（用户反馈的"退格无效"根因）
    return this.applyBackspace(out)
  }

  /** 退格归一：bs=0x08 / del=0x7f（两种模式都生效）。 */
  private applyBackspace(data: string): string {
    const DEL = String.fromCharCode(0x7f)
    const BS = String.fromCharCode(0x08)
    return this.o.backspace === 'del' ? data.split(BS).join(DEL) : data.split(DEL).join(BS)
  }

  /**
   * 逐字符跟踪用户输入，回车时登记成一条可审计的命令（I3）。
   * 注意只登记、不重发：按键已经在上面发出去了。
   */
  private trackInput(data: string): void {
    for (const ch of data) {
      if (ch === '\r' || ch === '\n') {
        const command = this.inputBuffer.trim()
        this.inputBuffer = ''
        if (command !== '') this.executor.submitInput(command)
        continue
      }
      if (ch === '\x7f' || ch === '\b') {
        this.inputBuffer = this.inputBuffer.slice(0, -1)
        continue
      }
      if (ch >= ' ') this.inputBuffer += ch
    }
  }

  async resize(cols: number, rows: number): Promise<void> {
    void rows
    this.cols = cols
    // 只做传输层窗口协商（SSH/PTY）；不再向设备发送 terminal width 等命令
    this.o.transport.resize?.(cols, rows)
  }

  /** 渲染层消费不过来时暂停/恢复底层读取（背压；不丢数据）。 */
  setPaused(paused: boolean): void {
    this.o.transport.setPaused?.(paused)
  }

  /**
   * Agent/自动化下发一条命令，等提示符并返回结构化结果（spec A2）。
   * 危险命令按策略拦截：deny 直接抛错；confirm 挂起审批并立即返回 pending_approval。
   */
  async sendCommand(
    command: string,
    opts: { actor: Actor; timeoutMs?: number },
  ): Promise<
    | { status: 'ok' | 'timeout'; cmdId: string; command: string; output: string }
    | { status: 'pending_approval'; approvalId: string; command: string }
  > {
    const pending = this.requestApproval(command, opts)
    if (pending !== undefined) return pending
    const result = await this.executor.send(command, { origin: 'agent', actor: opts.actor, ...(opts.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs }) })
    return { status: result.timedOut ? 'timeout' : 'ok', cmdId: result.cmdId, command, output: result.lines.map((l) => l.text).join('\n') }
  }

  /** 长任务异步下发：立即返回 cmdId，用 waitCommand/cancelCommand 跟踪与中断。 */
  async startCommand(
    command: string,
    opts: { actor: Actor; timeoutMs?: number },
  ): Promise<
    | { status: 'running'; cmdId: string; command: string }
    | { status: 'pending_approval'; approvalId: string; command: string }
  > {
    const pending = this.requestApproval(command, opts)
    if (pending !== undefined) return pending
    const { cmdId } = this.executor.start(command, { origin: 'agent', actor: opts.actor, ...(opts.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs }) })
    return { status: 'running', cmdId, command }
  }

  waitCommand(cmdId: string, timeoutMs?: number): Promise<CommandTaskSnapshot | undefined> {
    return this.executor.wait(cmdId, timeoutMs)
  }

  getCommand(cmdId: string): CommandTaskSnapshot | undefined {
    return this.executor.snapshot(cmdId)
  }

  cancelCommand(cmdId: string): boolean {
    return this.executor.cancel(cmdId)
  }

  private requestApproval(
    command: string,
    opts: { actor: Actor; timeoutMs?: number },
  ): { status: 'pending_approval'; approvalId: string; command: string } | undefined {
    const decision = this.policy.check(command)
    if (decision === 'deny') {
      this.o.bus.emit({ type: 'transport.error', traceId: this.id, sessionId: this.id, code: 'E_POLICY_DENY', message: `命令被策略拒绝：${command}` })
      throw Object.assign(new Error(`命令被策略拒绝：${command}`), { code: 'E_POLICY_DENY' })
    }
    if (decision !== 'confirm') return undefined
    const { approvalId, result } = this.approvals.request(
      {
        sessionId: this.id,
        actor: opts.actor,
        command,
        reason: 'dangerous-command',
        ...(opts.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs }),
      },
      (r) => {
        this.o.bus.emit({ type: 'command.pending_approval', traceId: r.approvalId, sessionId: this.id, approvalId: r.approvalId, command, actor: opts.actor, reason: r.reason, expiresAt: r.expiresAt, t: r.createdAt })
      },
    )
    void result.then((status) => {
      if (status === 'approved') {
        this.o.bus.emit({ type: 'command.approved', traceId: approvalId, sessionId: this.id, approvalId, command, actor: opts.actor, t: this.nowMs() })
        void this.executor.start(command, { origin: 'agent', actor: opts.actor, ...(opts.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs }) })
      } else {
        this.o.bus.emit({ type: 'command.rejected', traceId: approvalId, sessionId: this.id, approvalId, command, actor: opts.actor, reason: status, t: this.nowMs() })
      }
    })
    return { status: 'pending_approval', approvalId, command }
  }

  /** 人类审批入口（UI / MCP 共用）。 */
  resolveApproval(approvalId: string, decision: 'approve' | 'reject'): boolean {
    return this.approvals.resolve(approvalId, decision)
  }

  listApprovals(): ReturnType<ApprovalQueue['list']> {
    return this.approvals.list()
  }

  /** 最近的行（供 Agent 增量读取；只返回行号 > sinceN 的行）。 */
  recentLines(sinceN?: number): TranscriptLine[] {
    const all = this.history.toArray()
    return sinceN === undefined ? all : all.filter((l) => l.n > sinceN)
  }

  /** 在支持文件传输的传输（SSH）上开启 SFTP；不支持则返回 undefined。 */
  async openSftp(): Promise<SftpSession | undefined> {
    const fn = (this.o.transport as { openSftp?: () => Promise<SftpSession> }).openSftp
    return fn === undefined ? undefined : fn.call(this.o.transport)
  }

  private nowMs(): number {
    return (this.o.now ?? Date.now)()
  }

  /** 原始字节流（渲染层写屏用；Transcript 只负责行元数据）。 */
  onData(cb: (chunk: Buffer) => void): () => void {
    if (this.rawHistory.length > 0) cb(Buffer.concat(this.rawHistory))
    this.rawSubs.add(cb)
    return () => this.rawSubs.delete(cb)
  }

  get stale(): boolean {
    return this.staleFlag
  }

  /** 当前未完成的输入行（设备回显是逐字符的，界面靠它实时重绘）。 */
  onPartial(cb: (text: string, spans: HighlightSpan[]) => void): () => void {
    if (this.lastPartial !== '') cb(this.lastPartial, this.spanFor(this.lastPartial))
    this.partialSubs.add(cb)
    return () => this.partialSubs.delete(cb)
  }

  onStale(cb: (idleMs: number) => void): () => void {
    this.staleSubs.add(cb)
    return () => this.staleSubs.delete(cb)
  }

  /** 订阅行元数据；晚订阅者会先收到历史行（banner 与首个提示符不能丢）。 */
  onLines(cb: (lines: TranscriptLine[]) => void): () => void {
    const past = this.history.toArray()
    if (past.length > 0) cb(past)
    this.uiSubs.add(cb)
    return () => this.uiSubs.delete(cb)
  }

  onState(cb: (s: TransportState) => void): () => void {
    this.stateSubs.add(cb)
    return () => this.stateSubs.delete(cb)
  }

  async dispose(reason = 'user'): Promise<void> {
    await this.o.recorder?.close(reason)
    this.executor.dispose()
    await this.o.transport.dispose()
  }

  private onChunk(chunk: Buffer): void {
    // 按会话字符集增量转成 UTF-8（utf-8 恒等透传）。不完整的尾字节留到下一个 chunk。
    const fed = this.transcoder.feed(chunk)
    const data = Buffer.isBuffer(fed) ? fed : Buffer.from(fed)
    if (data.length === 0) return
    this.o.recorder?.appendChunk(data, (this.o.now ?? Date.now)())
    this.rawHistory.push(Buffer.from(data))
    this.rawHistoryBytes += data.length
    while (this.rawHistoryBytes > 256 * 1024 && this.rawHistory.length > 1) {
      const dropped = this.rawHistory.shift()
      this.rawHistoryBytes -= dropped?.length ?? 0
    }

    // 原始字节仍推给订阅者（录制/回放/排障用；屏幕已改为行模型渲染）
    for (const cb of this.rawSubs) cb(data)

    const t = (this.o.now ?? Date.now)()
    const lines = this.splitter.feed(data, t)

    // 提示符/分页标记通常没有换行：它们**不进历史**，只作为事件处理。
    // 进了历史就会和"界面渲染的当前行"重复写入 → 连敲回车时提示符重复、行号错位。
    const tail = this.splitter.pendingText().trim()
    let promptHit = false
    if (tail !== '') {
      if (PAGING_MARKER.test(tail)) {
        // 仅从行历史中丢弃分页提示，不自动发空格翻页（由用户自己操作）
        this.splitter.dropPending()
      } else if (matchesPrompt(tail, this.profile)) {
        // 提示符**保留在当前输入行里**（不提交、也不丢弃）：
        // 屏上表现为 "rp2#<正在输入>" 一行，回车后由设备换行整体提交为一行。
        promptHit = true
      }
    }

    for (const line of lines) {
      const pendingCommand = this.executor.inputCommand ?? this.executor.currentCommand
      line.kind = classifyLine({
        text: line.text,
        isFirstLine: !this.seenPrompt && pendingCommand === undefined,
        ...(pendingCommand === undefined ? {} : { pendingCommand }),
        profile: this.profile,
      })
      if (!this.seenPrompt && line.kind === 'banner') this.bannerLines.push(line.text)
      if (line.kind === 'command') {
        const cmdId = this.executor.inputCmdId ?? this.executor.currentCmdId
        if (cmdId !== undefined) line.cmdId = cmdId
        const actor = this.executor.currentActor
        if (actor !== undefined) line.actor = actor
      }
      // 刷屏（单 chunk 大量行）时跳过高亮计算（渲染层已按 xterm 缓冲区本地高亮），避免主线程被拖慢
      if (this.o.highlighter !== undefined && lines.length <= 200) {
        const spans = this.o.highlighter({ text: line.text, kind: line.kind })
        if (spans.length > 0) line.spans = spans
      }
      // 提示符**带换行**时它会是一条正式的行（此时保留在历史里），同样要触发"命令结束"逻辑
      if (matchesPrompt(line.text, this.profile)) promptHit = true
    }

    if (lines.length > 0) {
      applyWrapLookahead(lines, this.cols)
      this.emit(lines)
    }

    if (promptHit) {
      if (!this.seenPrompt) {
        // banner 已收齐：此刻认厂牌最稳
        const detected = detectProfile(this.bannerText)
        if (detected.id !== this.profile.id) this.setProfile(detected)
      }
      this.seenPrompt = true
      if (this.staleFlag) {
        this.staleFlag = false
        for (const cb of this.staleSubs) cb(0)
      }
      this.o.transport.markCommandDone?.()
      this.executor.notifyPrompt()
    }
    this.emitPartial()
  }

  private emitPartial(): void {
    const text = this.splitter.pendingText()
    if (text === this.lastPartial) return
    this.lastPartial = text
    const spans = this.spanFor(text)
    for (const cb of this.partialSubs) cb(text, spans)
  }

  private spanFor(text: string): HighlightSpan[] {
    if (this.o.highlighter === undefined || text.trim() === '') return []
    try {
      return this.o.highlighter({ text, kind: 'command' })
    } catch {
      return []
    }
  }

  private emit(lines: TranscriptLine[]): void {
    this.o.recorder?.appendLines(lines)
    for (const line of lines) this.history.push(line)
    for (const cb of this.uiSubs) cb(lines)
    for (const line of lines) {
      this.o.bus.emit({ type: 'session.line', traceId: this.id, sessionId: this.id, n: line.n, t: line.t, kind: line.kind })
      for (const cb of this.lineSubs) cb(line)
    }
  }
}
