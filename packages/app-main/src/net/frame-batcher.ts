export interface FrameBatcherOptions {
  /** 合并窗口（ms）。 */
  intervalMs?: number
  onFlush: (data: Uint8Array, seq: number) => void
}

/**
 * 把高频小 chunk 合并成一帧后再外发（IPC），避免刷屏时逐 chunk 淹没渲染进程。
 * 只做合并与定时：**不改变字节内容与顺序**；帧的 seq 取批内最后一块的序号，
 * 渲染层据此做重放/实时去重。
 */
export class FrameBatcher {
  private chunks: Uint8Array[] = []
  private timer: ReturnType<typeof setTimeout> | undefined
  private lastSeq = 0
  private readonly intervalMs: number
  private readonly onFlush: (data: Uint8Array, seq: number) => void

  constructor(o: FrameBatcherOptions) {
    this.intervalMs = o.intervalMs ?? 16
    this.onFlush = o.onFlush
  }

  push(chunk: Uint8Array, seq: number): void {
    this.chunks.push(chunk)
    this.lastSeq = seq
    if (this.timer !== undefined) return
    this.timer = setTimeout(() => this.flush(), this.intervalMs)
  }

  flush(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
    if (this.chunks.length === 0) return
    const chunks = this.chunks
    this.chunks = []
    const total = chunks.reduce((n, c) => n + c.length, 0)
    const out = new Uint8Array(total)
    let offset = 0
    for (const c of chunks) {
      out.set(c, offset)
      offset += c.length
    }
    this.onFlush(out, this.lastSeq)
  }

  /** 丢弃未发数据并取消定时（会话关闭时调用，避免泄漏与迟到外发）。 */
  dispose(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
    this.chunks = []
  }
}
