import { afterEach, describe, expect, it, vi } from 'vitest'
import { FrameBatcher } from './frame-batcher.js'

const bytes = (...vals: number[]): Uint8Array => Uint8Array.from(vals)

afterEach(() => vi.useRealTimers())

describe('FrameBatcher', () => {
  it('窗口内多个 chunk 合并为一帧，字节顺序不变，seq 取最后一块', () => {
    const flush = vi.fn()
    const b = new FrameBatcher({ intervalMs: 16, onFlush: flush })
    b.push(bytes(1, 2), 1)
    b.push(bytes(3), 2)
    expect(flush).not.toHaveBeenCalled()
    b.flush()
    expect(flush).toHaveBeenCalledTimes(1)
    const call = flush.mock.calls[0] as unknown as [Uint8Array, number]
    expect(Array.from(call[0])).toEqual([1, 2, 3])
    expect(call[1]).toBe(2)
  })

  it('到达合并窗口后自动外发', () => {
    vi.useFakeTimers()
    const flush = vi.fn()
    const b = new FrameBatcher({ intervalMs: 16, onFlush: flush })
    b.push(bytes(9), 5)
    vi.advanceTimersByTime(16)
    expect(flush).toHaveBeenCalledTimes(1)
  })

  it('空批不触发外发', () => {
    const flush = vi.fn()
    new FrameBatcher({ onFlush: flush }).flush()
    expect(flush).not.toHaveBeenCalled()
  })

  it('dispose 丢弃未发数据并取消定时', () => {
    vi.useFakeTimers()
    const flush = vi.fn()
    const b = new FrameBatcher({ intervalMs: 16, onFlush: flush })
    b.push(bytes(1), 1)
    b.dispose()
    vi.advanceTimersByTime(100)
    expect(flush).not.toHaveBeenCalled()
  })
})
