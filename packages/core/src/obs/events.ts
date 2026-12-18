import { randomUUID } from 'node:crypto'
import type { Actor, Protocol, TransportState } from '../transcript/types.js'

/** 命令来源。审计与后续 agent 接入都靠它区分"谁动的设备"（spec §12.2）。 */
export type Origin = 'user' | 'automation' | 'agent'

export type CotermEvent =
  | { type: 'session.started'; traceId: string; sessionId: string; deviceId: string; protocol: Protocol; host?: string; port?: number; user?: string; t: number }
  | { type: 'session.line'; traceId: string; sessionId: string; n: number; t: number; kind: string }
  | { type: 'command.sent'; traceId: string; sessionId: string; cmdId: string; command: string; origin: Origin; actor?: Actor; t: number }
  | {
      type: 'command.progress'
      traceId: string
      sessionId: string
      cmdId: string
      command: string
      origin: Origin
      actor?: Actor
      elapsedMs: number
      lineCount: number
      lastLine?: string
      t: number
    }
  | {
      type: 'command.done'
      traceId: string
      cmdId: string
      ms: number
      errorCode?: string
      timedOut: boolean
      cancelled?: boolean
      sessionId?: string
      command?: string
      origin?: Origin
      actor?: Actor
      lineCount?: number
      lastLine?: string
    }
  | { type: 'command.pending_approval'; traceId: string; sessionId: string; approvalId: string; command: string; actor: Actor; reason: string; expiresAt: number; t: number }
  | { type: 'command.approved'; traceId: string; sessionId: string; approvalId: string; command: string; actor: Actor; t: number }
  | { type: 'command.rejected'; traceId: string; sessionId: string; approvalId: string; command: string; actor: Actor; reason: string; t: number }
  | { type: 'file.list'; traceId: string; sessionId: string; dir: string; count: number; t: number }
  | { type: 'file.upload'; traceId: string; sessionId: string; remotePath: string; bytes: number; t: number }
  | { type: 'file.download'; traceId: string; sessionId: string; remotePath: string; bytes: number; t: number }
  | { type: 'file.delete'; traceId: string; sessionId: string; path: string; t: number }
  | { type: 'file.mkdir'; traceId: string; sessionId: string; path: string; t: number }
  | { type: 'file.rename'; traceId: string; sessionId: string; from: string; to: string; t: number }
  | { type: 'transport.state'; traceId: string; sessionId: string; state: TransportState }
  | { type: 'transport.error'; traceId: string; sessionId: string; code: string; message: string }
  | { type: 'transport.suspectStale'; traceId: string; sessionId: string; idleMs: number }
  | { type: 'plugin.event'; pluginId: string; method: string; ms: number; ok: boolean }
  | { type: 'session.closed'; traceId: string; sessionId: string; reason: string; t: number }

export type EventSink = (event: CotermEvent) => void

/**
 * 结构化事件总线。事件是"可观测性底座"的最小单位：后续 agent、审计、
 * 指标面板都从这里派生，不允许各模块自己另搞一套日志。
 */
export class EventBus {
  private readonly sink?: EventSink
  private readonly subscribers = new Set<EventSink>()

  constructor(sink?: EventSink) {
    this.sink = sink
  }

  newTraceId(): string {
    return randomUUID()
  }

  emit(event: CotermEvent): void {
    this.sink?.(event)
    for (const subscriber of this.subscribers) {
      try {
        subscriber(event)
      } catch {
        // 订阅者是自己人，但不能让一个坏订阅者吞掉整条事件流
      }
    }
  }

  subscribe(fn: EventSink): () => void {
    this.subscribers.add(fn)
    return () => {
      this.subscribers.delete(fn)
    }
  }
}
