import { describe, expect, it, vi } from 'vitest'
import { PagingDriver } from './paging.js'
import type { TranscriptLine } from '../transcript/types.js'

const more = (n: number): TranscriptLine => ({ n, t: 0, text: '--More--', raw: '--More--', wrapped: false, kind: 'output' })
const output = (n: number): TranscriptLine => ({ n, t: 0, text: 'line of config', raw: 'line of config', wrapped: false, kind: 'output' })

describe('PagingDriver', () => {
  it('看到 --More-- 只发一个空格', () => {
    const send = vi.fn()
    const d = new PagingDriver({ onSend: send, minGapMs: 0, clock: () => 0 })
    expect(d.onLine(more(1))).toBe(true)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith(' ')
    expect(d.pageCount).toBe(1)
  })
  it('最小间隔内的标记被延后补发而不是丢弃（否则设备卡在 --More--）', () => {
    vi.useFakeTimers()
    try {
      const send = vi.fn()
      const d = new PagingDriver({ onSend: send, minGapMs: 150, clock: () => Date.now() })
      d.onLine(more(1))
      expect(send).toHaveBeenCalledTimes(1)
      d.onLine(more(2)) // 间隔内：先节流
      expect(send).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(150)
      expect(send).toHaveBeenCalledTimes(2) // 必须补发，绝不让设备停住
    } finally {
      vi.useRealTimers()
    }
  })
  it('节流窗口内的多个标记合并为一次补发', () => {
    vi.useFakeTimers()
    try {
      const send = vi.fn()
      const d = new PagingDriver({ onSend: send, minGapMs: 150, clock: () => Date.now() })
      d.onLine(more(1))
      d.onLine(more(2))
      d.onLine(more(3))
      expect(send).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(150)
      expect(send).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
  it('提示符结束后取消待补发的翻页（不把空格漏进下一条命令）', () => {
    vi.useFakeTimers()
    try {
      const send = vi.fn()
      const d = new PagingDriver({ onSend: send, minGapMs: 150, clock: () => Date.now() })
      d.onLine(more(1))
      d.onLine(more(2))
      d.onLine({ n: 3, t: 0, text: 'rp2#', raw: 'rp2#', wrapped: false, kind: 'prompt' })
      vi.advanceTimersByTime(200)
      expect(send).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
  it('翻页期间用户按键进队列，结束后按序回放（防 q 泄漏）', () => {
    const send = vi.fn()
    const d = new PagingDriver({ onSend: send, minGapMs: 0, clock: () => 0 })
    d.enqueueUserInput('q')
    d.enqueueUserInput('show clock\r')
    expect(d.queuedBytes).toBe(12)
    d.flushUserInput()
    expect(send).toHaveBeenLastCalledWith('qshow clock\r')
  })
  it('连续无内容进展达到上限触发 onStalled', () => {
    const onStalled = vi.fn()
    const d = new PagingDriver({ onSend: () => {}, minGapMs: 0, maxStalls: 2, onStalled, clock: () => 0 })
    d.onLine(more(1))
    d.onLine(more(2))
    d.onLine(more(3))
    expect(onStalled).toHaveBeenCalledTimes(1)
  })
  it('中间有真实输出则不算卡死', () => {
    const onStalled = vi.fn()
    const d = new PagingDriver({ onSend: () => {}, minGapMs: 0, maxStalls: 2, onStalled, clock: () => 0 })
    d.onLine(more(1))
    d.onLine(output(2))
    d.onLine(more(3))
    expect(onStalled).not.toHaveBeenCalled()
  })
  it('识别 Cisco/Huawei 风格的分页标记', () => {
    const send = vi.fn()
    const d = new PagingDriver({ onSend: send, minGapMs: 0, clock: () => 0 })
    d.onLine({ n: 1, t: 0, text: '  ---- More ----', raw: '', wrapped: false, kind: 'output' })
    d.onLine({ n: 2, t: 0, text: '---- More ----', raw: '', wrapped: false, kind: 'output' })
    expect(send).toHaveBeenCalledTimes(2)
  })
})
