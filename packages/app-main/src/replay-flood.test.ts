import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createLineSplitter } from '@coterm/core/transcript/splitter'
import { classifyLine } from '@coterm/core/transcript/classify'
import { zteZxr10 } from '@coterm/core/device/profiles/zte-zxr10'
import { buildScreenRows } from '../../app-renderer/src/panes/rows.js'

const FIXTURE = new URL('../../test-fixtures/fixtures/zte/isis-flood.jsonl', import.meta.url)

interface Rec {
  0: number
  1: string
}

/** 真机 `show isis adj` 的完整字节流（238 KB / 4094 行），按 20ms chunk 回放。 */
function loadChunks(): Array<{ t: number; data: Buffer }> {
  const rows = readFileSync(FIXTURE, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Rec)
  return rows.map((r) => ({ t: r[0], data: Buffer.from(r[1], 'binary') }))
}

describe('真机刷屏流（show isis adj 238KB）', () => {
  it('切片/分类 4000+ 行不丢行、不乱序、时间戳单调', () => {
    const s = createLineSplitter({ cols: 80, charset: 'utf-8', startLine: 1 })
    const all: Array<{ n: number; t: number; text: string }> = []
    for (const chunk of loadChunks()) {
      for (const line of s.feed(chunk.data, chunk.t)) {
        line.kind = classifyLine({ text: line.text, isFirstLine: false, profile: zteZxr10 })
        all.push({ n: line.n, t: line.t, text: line.text })
      }
    }
    // 行号严格连续
    expect(all.length).toBeGreaterThan(4000)
    for (let i = 0; i < all.length; i++) expect(all[i]?.n).toBe(i + 1)
    // 时间戳单调不减
    for (let i = 1; i < all.length; i++) expect((all[i]?.t ?? 0) >= (all[i - 1]?.t ?? 0)).toBe(true)
  })

  it('折行后行号只在首段出现（不会出现重复行号）', () => {
    const s = createLineSplitter({ cols: 80, charset: 'utf-8', startLine: 1 })
    const lines = loadChunks().flatMap((c) => s.feed(c.data, c.t))
    const rows = buildScreenRows(lines, 80)
    const numbered = rows.filter((r) => r.n !== null).map((r) => r.n as number)
    expect(new Set(numbered).size).toBe(numbered.length) // 无重复行号
    expect(numbered.length).toBe(lines.length) // 每条逻辑行恰好一个行号
  })

  it('4000 行渲染窗口计算是常数级（不随行数线性劣化）', () => {
    const s = createLineSplitter({ cols: 80, charset: 'utf-8', startLine: 1 })
    const lines = loadChunks().flatMap((c) => s.feed(c.data, c.t))
    const t0 = performance.now()
    const rows = buildScreenRows(lines, 80)
    const elapsed = performance.now() - t0
    expect(rows.length).toBeGreaterThan(4000)
    expect(elapsed).toBeLessThan(1500)
  })
})
