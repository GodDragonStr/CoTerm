import { describe, expect, it } from 'vitest'
import { EventBus } from './events.js'
import { Metrics } from './metrics.js'

describe('EventBus', () => {
  it('同一会话事件共享 traceId', () => {
    const seen: string[] = []
    const bus = new EventBus((e) => seen.push(e.traceId))
    const traceId = bus.newTraceId()
    bus.emit({ type: 'session.started', traceId, sessionId: 's1', deviceId: 'd1', protocol: 'telnet', t: 1 })
    bus.emit({ type: 'session.closed', traceId, sessionId: 's1', reason: 'user', t: 2 })
    expect(new Set(seen)).toEqual(new Set([traceId]))
  })
  it('退订后不再收到', () => {
    const bus = new EventBus()
    let n = 0
    const off = bus.subscribe(() => n++)
    bus.emit({ type: 'session.closed', traceId: 't', sessionId: 's', reason: 'x', t: 1 })
    off()
    bus.emit({ type: 'session.closed', traceId: 't', sessionId: 's', reason: 'x', t: 2 })
    expect(n).toBe(1)
  })
  it('订阅者抛错不影响其它订阅者', () => {
    const bus = new EventBus()
    let seen = 0
    bus.subscribe(() => {
      throw new Error('boom')
    })
    bus.subscribe(() => seen++)
    expect(() => bus.emit({ type: 'session.closed', traceId: 't', sessionId: 's', reason: 'x', t: 1 })).not.toThrow()
    expect(seen).toBe(1)
  })
})

describe('Metrics', () => {
  it('计数与 p95', () => {
    const m = new Metrics()
    for (let i = 1; i <= 100; i++) m.observe('cmd.ms', i)
    m.inc('cmd.count')
    const s = m.snapshot()
    expect(s['cmd.count']?.count).toBe(1)
    expect(s['cmd.ms']?.p95).toBe(95)
  })
  it('样本窗口有上限，不会无限增长', () => {
    const m = new Metrics()
    for (let i = 0; i < 5000; i++) m.observe('x', i)
    expect(m.sampleCount('x')).toBeLessThanOrEqual(1000)
  })
})
