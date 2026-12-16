import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createLineSplitter } from '@coterm/core/transcript/splitter'
import { currentInputLine, reconcileLocalEcho } from './echo.js'

const FIXTURE = new URL('../../../test-fixtures/fixtures/zte/typing-capture.jsonl', import.meta.url)

interface Rec { 0: number; 1: string }

/** 用真机捕获的"输入 s h o 空格 c ? 退格 w 回车"字节流，复现输入行显示。 */
function replay(): { partial: string; committed: string[] } {
  const rows = readFileSync(FIXTURE, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Rec)
  const s = createLineSplitter({ cols: 80, charset: 'utf-8', startLine: 1 })
  const committed: string[] = []
  for (const [, data] of rows) {
    if (data.startsWith('#####')) continue
    for (const line of s.feed(Buffer.from(data, 'binary'), 0)) committed.push(line.text)
  }
  return { partial: s.pendingText(), committed }
}

describe('真机输入回显（? / 空格 / 退格）', () => {
  it('输入 ? 之后，输入行显示设备重画的 "rp2#sho c"，不残留 "?"', () => {
    const { partial, committed } = replay()
    // 帮助行必须作为历史行保留
    expect(committed.some((l) => l.includes('car-statistics'))).toBe(true)
    // 设备重画的行以提示符开头，且不含我们本地多出来的 '?'
    const line = currentInputLine(partial, reconcileLocalEcho(partial, 'sho c?'))
    expect(line).not.toContain('?')
  })

  it('退格（\\b \\b）之后输入行长度正确减少', () => {
    const s = createLineSplitter({ cols: 80, charset: 'utf-8', startLine: 1 })
    s.feed(Buffer.from('rp2#sho c?'), 0)
    const before = s.pendingText().length
    s.feed(Buffer.from('\x08 \x08'), 0)
    expect(s.pendingText().length).toBe(before - 1)
  })

  it('本地回显与设备重画冲突时不产生双写（currentInputLine 不重复）', () => {
    const partial = 'rp2#sho c'
    expect(currentInputLine(partial, reconcileLocalEcho(partial, 'sho c'))).toBe('rp2#sho c')
  })
})
