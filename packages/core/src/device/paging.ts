import type { TranscriptLine } from '../transcript/types.js'

export interface PagingDriverOptions {
  onSend: (data: string) => void
  /** 分页标记正则；默认覆盖 ZTE / Cisco / Huawei 三种写法。 */
  markerRe?: RegExp
  /** 两次翻页之间的最小间隔，防止把设备打爆。 */
  minGapMs?: number
  /** 连续多少个分页标记、其间没有任何真实输出，判定设备卡死。 */
  maxStalls?: number
  onStalled?: () => void
  clock?: () => number
}

export const PAGING_MARKER = /(--More--|---- More ----|\(More\))\s*$/
const DEFAULT_MARKER = PAGING_MARKER

/**
 * 分页驱动器 + 输入保护（spec §10.4）。
 *
 * 真机教训（见 packages/test-fixtures/fixtures/zte/raw.bin）：翻页时按下的键会留在输入行里，
 * 导致下一条命令变成 `how running-config`、`show clock` 前多了个 `q`。
 * 所以翻页期间的用户输入一律入队，翻页结束后按序回放。
 */
export class PagingDriver {
  private readonly onSend: (data: string) => void
  private readonly markerRe: RegExp
  private readonly minGapMs: number
  private readonly maxStalls: number
  private readonly onStalled: (() => void) | undefined
  private readonly clock: () => number
  private lastSendAt = Number.NEGATIVE_INFINITY
  private stalls = 0
  private stalled = false
  private pages = 0
  private queue: string[] = []
  private queued = 0
  private inPaging = false
  private deferred: ReturnType<typeof setTimeout> | undefined

  constructor(o: PagingDriverOptions) {
    this.onSend = o.onSend
    this.markerRe = o.markerRe ?? DEFAULT_MARKER
    this.minGapMs = o.minGapMs ?? 150
    this.maxStalls = o.maxStalls ?? 3
    this.onStalled = o.onStalled
    this.clock = o.clock ?? Date.now
  }

  get pageCount(): number {
    return this.pages
  }

  get queuedBytes(): number {
    return this.queued
  }

  /** 是否正处于"翻页等待"状态：此期间的用户输入必须排队，不能直接下发。 */
  get blocking(): boolean {
    return this.inPaging
  }

  /** 分页标记到达（通常没有换行、不该进历史）。 */
  onMarker(): boolean {
    return this.handleMarker()
  }

  /** 返回是否因为该行触发了翻页。 */
  onLine(line: TranscriptLine): boolean {
    if (!this.markerRe.test(line.text)) {
      // 有真实输出 = 设备还在往前走
      this.stalls = 0
      this.stalled = false
      if (line.kind === 'prompt') {
        this.inPaging = false
        this.cancelDeferred()
      }
      return false
    }
    return this.handleMarker()
  }

  private handleMarker(): boolean {
    this.inPaging = true
    this.stalls += 1
    if (this.stalls > this.maxStalls && !this.stalled) {
      this.stalled = true
      this.onStalled?.()
    }

    const now = this.clock()
    const wait = this.minGapMs - (now - this.lastSendAt)
    if (wait > 0) {
      // 节流命中：绝不能丢弃该标记——丢了下一次就不会再翻页，设备会永远停在 --More--。
      // 只把翻页延后到间隔满足；窗口内的多个标记合并为一次补发。
      if (this.deferred === undefined) {
        this.deferred = setTimeout(() => {
          this.deferred = undefined
          this.lastSendAt = this.clock()
          this.pages += 1
          this.onSend(' ')
        }, wait)
      }
      return false
    }
    this.lastSendAt = now
    this.pages += 1
    this.onSend(' ')
    return true
  }

  private cancelDeferred(): void {
    if (this.deferred !== undefined) {
      clearTimeout(this.deferred)
      this.deferred = undefined
    }
  }

  enqueueUserInput(data: string): void {
    this.queue.push(data)
    this.queued += data.length
  }

  flushUserInput(): void {
    this.inPaging = false
    this.cancelDeferred()
    if (this.queue.length === 0) return
    const all = this.queue.join('')
    this.queue = []
    this.queued = 0
    this.onSend(all)
  }
}
