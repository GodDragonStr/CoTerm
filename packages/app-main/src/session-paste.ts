import type { CommandExecutor } from '@coterm/core/exec/executor'

export interface PasteOptions {
  /** 每批字符数。 */
  chunkSize?: number
  /** 批间间隔（ms）：给设备留出回显/处理时间。 */
  intervalMs?: number
  /** 发送函数（通常是 transport.write）。 */
  send: (data: string) => void
}

/**
 * 稳定可靠的大段粘贴。
 *
 * 路由器配置动辄几十条命令，一次性 write 会：
 * - 冲垮设备输入缓冲（丢命令/截断）；
 *  - 让回显与输入错位。
 *
 * 所以按"小块 + 间隔"发送，并且**可随时中断**（Esc / 停止按钮）。
 */
export class PasteSession {
  private timer: ReturnType<typeof setTimeout> | undefined
  private offset = 0
  private readonly text: string
  private readonly chunkSize: number
  private readonly intervalMs: number
  private readonly send: (data: string) => void
  private cancelled = false
  private finished = false

  constructor(text: string, o: PasteOptions) {
    // 统一行结束符：设备认 \r
    this.text = text.replace(/\r\n?/g, '\n').replace(/\n/g, '\r')
    // 大批量（10w+ 行）默认按 2KB/2ms 发送：约数 MB/s，同时给设备留出处理时间；可随时中断
    this.chunkSize = o.chunkSize ?? 2048
    this.intervalMs = o.intervalMs ?? 2
    this.send = o.send
  }

  get progress(): { sent: number; total: number } {
    return { sent: Math.min(this.offset, this.text.length), total: this.text.length }
  }

  get done(): boolean {
    return this.finished || this.cancelled
  }

  start(onProgress?: (sent: number, total: number) => void): void {
    const step = (): void => {
      if (this.cancelled) return
      if (this.offset >= this.text.length) {
        this.finished = true
        onProgress?.(this.text.length, this.text.length)
        return
      }
      // 尽量在换行处切分，避免把一条命令劈开
      let end = Math.min(this.offset + this.chunkSize, this.text.length)
      const nextBreak = this.text.indexOf('\r', end)
      if (nextBreak > 0 && nextBreak - end < this.chunkSize) end = nextBreak + 1
      this.send(this.text.slice(this.offset, end))
      this.offset = end
      if (this.offset >= this.text.length) this.finished = true
      onProgress?.(this.offset, this.text.length)
      if (this.finished) return
      this.timer = setTimeout(step, this.intervalMs)
    }
    this.timer = setTimeout(step, 0)
  }

  cancel(): void {
    this.cancelled = true
    if (this.timer !== undefined) clearTimeout(this.timer)
  }
}

/** 会话侧粘贴管理：同一时刻只允许一个粘贴任务。 */
export class PasteController {
  private current: PasteSession | undefined

  constructor(private readonly exec: CommandExecutor) {}

  start(text: string, onProgress?: (sent: number, total: number) => void, o: Partial<PasteOptions> = {}): PasteSession {
    this.cancel()
    const session = new PasteSession(text, {
      send: (data) => this.exec.sendRaw(data, 'user'),
      ...o,
    })
    this.current = session
    session.start(onProgress)
    return session
  }

  cancel(): void {
    this.current?.cancel()
    this.current = undefined
  }

  get progress(): { sent: number; total: number } | undefined {
    const cur = this.current
    return cur === undefined ? undefined : cur.progress
  }

  get active(): boolean {
    return this.current !== undefined && !this.current.done
  }
}
