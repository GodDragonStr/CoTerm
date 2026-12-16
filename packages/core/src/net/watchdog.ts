export interface IdleWatchdogOptions {
  /** 静默多久算"疑似断开"。 */
  idleMs: number
  onStale: (idleMs: number) => void
  clock?: () => number
}

/**
 * 半开连接看门狗（spec Review Focus 1）。
 *
 * 设备掉电、拔网线、NAT 超时都不会发 FIN，TCP 连接会"看起来还活着"。
 * 判据刻意保守：只有"刚发过命令、并且长时间没有任何数据回来"才算疑似断开，
 * 纯空闲的会话（人正在看屏幕想事情）不误报，也绝不自动断开。
 */
export class IdleWatchdog {
  private readonly idleMs: number
  private readonly onStale: (idleMs: number) => void
  private readonly clock: () => number
  private lastActivity: number
  private pendingCommand = false
  private reported = false

  constructor(o: IdleWatchdogOptions) {
    this.idleMs = o.idleMs
    this.onStale = o.onStale
    this.clock = o.clock ?? Date.now
    this.lastActivity = this.clock()
  }

  noteActivity(): void {
    this.lastActivity = this.clock()
    this.reported = false
  }

  notePendingCommand(): void {
    this.pendingCommand = true
    this.reported = false
  }

  noteCommandDone(): void {
    this.pendingCommand = false
    this.reported = false
  }

  tick(now: number = this.clock()): void {
    if (!this.pendingCommand || this.reported) return
    const idle = now - this.lastActivity
    if (idle >= this.idleMs) {
      this.reported = true
      this.onStale(idle)
    }
  }

  stop(): void {
    this.pendingCommand = false
    this.reported = false
  }
}
