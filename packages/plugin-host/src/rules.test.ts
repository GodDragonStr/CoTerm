import { describe, expect, it } from 'vitest'
import { compileRules } from './rules.js'
import { FrameDecoder, encodeFrame } from '@coterm/plugin-sdk'

describe('compileRules（高亮快速路径）', () => {
  it('同一行多条规则各自命中，位置正确', () => {
    const rules = compileRules([
      { pattern: '%Error\\s+\\d{6}', style: { fg: '#f00' } },
      { pattern: 'Invalid', style: { fg: '#ff0' } },
    ])
    const spans = rules.highlight({ text: "%Error 140303: Invalid input detected at '^' marker.", kind: 'error' })
    expect(spans).toHaveLength(2)
    expect(spans[0]).toMatchObject({ start: 0, end: 13 })
    expect(spans[1]?.start).toBe(15)
  })

  it('一条正则全局多处命中', () => {
    const rules = compileRules([{ pattern: 'DOWN', style: {} }])
    expect(rules.highlight({ text: 'Gi0/1 DOWN, Gi0/2 DOWN', kind: 'output' })).toHaveLength(2)
  })

  it('非法正则只跳过该条，不影响其它规则', () => {
    const rules = compileRules([{ pattern: '([', style: {} }, { pattern: 'ok', style: {} }])
    expect(rules.ruleCount).toBe(1)
    expect(rules.highlight({ text: 'ok', kind: 'output' })).toHaveLength(1)
  })

  it('kinds 过滤生效', () => {
    const rules = compileRules([{ pattern: 'x', style: {}, kinds: ['error'] }])
    expect(rules.highlight({ text: 'x', kind: 'output' })).toHaveLength(0)
    expect(rules.highlight({ text: 'x', kind: 'error' })).toHaveLength(1)
  })

  it('单行 span 数量有上限（防劣质规则打爆渲染）', () => {
    const rules = compileRules([{ pattern: '.', style: {} }])
    expect(rules.highlight({ text: 'a'.repeat(200), kind: 'output' }).length).toBeLessThanOrEqual(32)
  })
})

describe('NDJSON 帧协议', () => {
  it('跨 chunk 的帧能正确重组', () => {
    const decoder = new FrameDecoder()
    const first = JSON.stringify({ jsonrpc: '2.0', id: 1, result: 'a'.repeat(50) })
    expect(decoder.push(first.slice(0, 30))).toHaveLength(0)
    const frames = decoder.push(`${first.slice(30)}\n`)
    expect(frames).toHaveLength(1)
  })

  it('多帧一次到达全部解出，坏帧被丢弃', () => {
    const decoder = new FrameDecoder()
    const text = `${encodeFrame({ jsonrpc: '2.0', id: 1, result: 1 })}not-json\n${encodeFrame({ jsonrpc: '2.0', id: 2, result: 2 })}`
    const frames = decoder.push(text)
    expect(frames.map((f) => ('id' in f ? f.id : null))).toEqual([1, 2])
  })
})

describe('重叠命中去重（真机根因：rp2# 同时命中提示符与 rp\\d+ 规则）', () => {
  it('两条规则命中同一段文本时只保留一个 span', () => {
    const rules = compileRules([
      { pattern: 'rp\\d+', style: { fg: '#1' } },
      { pattern: 'rp2#', style: { fg: '#2' } },
    ])
    const spans = rules.highlight({ text: 'rp2#', kind: 'prompt' })
    expect(spans).toHaveLength(1)
    expect(spans[0]).toMatchObject({ start: 0, end: 4 })
  })
  it('部分重叠时保留未重叠剩余（abcd 一种色、ef 另一种色），不重复渲染', () => {
    const rules = compileRules([
      { pattern: 'abcd', style: { fg: '#1' } },
      { pattern: 'cdef', style: { fg: '#2' } },
    ])
    const spans = rules.highlight({ text: 'abcdef', kind: 'output' })
    expect(spans.map((s) => [s.start, s.end, s.style.fg])).toEqual([[0, 4, '#1'], [4, 6, '#2']])
  })
})
