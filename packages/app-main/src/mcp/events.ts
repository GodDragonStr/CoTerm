import type { CotermEvent, EventBus } from '@coterm/core/obs/events'

export interface SequencedEvent {
  seq: number
  event: CotermEvent
}

/**
 * 给事件总线加全局递增序号并保留有限历史，供 Agent 增量拉取（`since(seq)`）。
 * 事件是"AI 可观测"的唯一真相源，MCP 工具与 UI 都从这里派生。
 */
export class EventLog {
  private seqCounter = 0
  private readonly buf: SequencedEvent[] = []
  private readonly cap: number
  private readonly unsub: () => void

  constructor(bus: EventBus, cap = 2000) {
    this.cap = cap
    this.unsub = bus.subscribe((event) => {
      this.seqCounter += 1
      this.buf.push({ seq: this.seqCounter, event })
      if (this.buf.length > this.cap) this.buf.splice(0, this.buf.length - this.cap)
    })
  }

  /** 返回序号 > sinceSeq 的事件（增量）。 */
  since(sinceSeq = 0): SequencedEvent[] {
    return this.buf.filter((e) => e.seq > sinceSeq)
  }

  get current(): number {
    return this.seqCounter
  }

  dispose(): void {
    this.unsub()
  }
}
