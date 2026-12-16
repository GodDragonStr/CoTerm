import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createLineSplitter } from './splitter.js'
import { LineRing } from './ring.js'

const RAW = readFileSync(new URL('../../../test-fixtures/fixtures/zte/raw.bin', import.meta.url))

describe('切行', () => {
  it('CRLF 切成独立行，行号连续', () => {
    const s = createLineSplitter({ cols: 80, charset: 'utf-8', startLine: 1 })
    const lines = s.feed(RAW, 1_763_000_000_000)
    expect(lines.length).toBeGreaterThan(40)
    expect(lines[0]?.n).toBe(1)
    expect(lines[1]?.n).toBe(2)
    expect(lines.every((l) => !l.text.includes('\r'))).toBe(true)
  })
  it('剥离 ANSI 但保留 raw', () => {
    const s = createLineSplitter({ cols: 80, charset: 'utf-8', startLine: 1 })
    const [line] = s.feed(Buffer.from('\x1b[31mDOWN\x1b[0m\r\n'), 1)
    expect(line?.text).toBe('DOWN')
    expect(line?.raw).toBe('\x1b[31mDOWN\x1b[0m')
  })
  it('孤立 CR 原地覆盖（进度条）', () => {
    const s = createLineSplitter({ cols: 80, charset: 'utf-8', startLine: 1 })
    s.feed(Buffer.from('10%\r'), 1)
    const [line] = s.feed(Buffer.from('20%\r\n'), 2)
    expect(line?.text).toBe('20%')
    expect(line?.n).toBe(1)
  })
  it('退格删除前一个字符', () => {
    const s = createLineSplitter({ cols: 80, charset: 'utf-8', startLine: 1 })
    const [line] = s.feed(Buffer.from('ab\bc\r\n'), 1)
    expect(line?.text).toBe('ac')
  })
  it('设备输出按字节分片喂入仍得到同样的行', () => {
    const whole = createLineSplitter({ cols: 80, charset: 'utf-8', startLine: 1 })
    const expected = whole.feed(RAW, 0).map((l) => l.text)
    const sliced = createLineSplitter({ cols: 80, charset: 'utf-8', startLine: 1 })
    const got: string[] = []
    for (let i = 0; i < RAW.length; i += 7) got.push(...sliced.feed(RAW.subarray(i, i + 7), 0).map((l) => l.text))
    expect(got).toEqual(expected)
  })
  it('环形缓冲到 50000 行后丢最旧', () => {
    const ring = new LineRing(50_000)
    for (let i = 1; i <= 50_001; i++) {
      ring.push({ n: i, t: 0, text: 'x', raw: 'x', wrapped: false, kind: 'output' })
    }
    expect(ring.size()).toBe(50_000)
    expect(ring.toArray()[0]?.n).toBe(2)
  })
})

describe('转义序列（I6）', () => {
  it('OSC 标题序列不会吞掉后续输出', () => {
    const s = createLineSplitter({ cols: 80, charset: 'utf-8', startLine: 1 })
    const lines = s.feed(Buffer.from('\x1b]0;router\x07hello\r\nworld\r\n'), 1)
    expect(lines.map((l) => l.text)).toEqual(['hello', 'world'])
  })
  it('字符集选择序列（ESC ( B）被剥离', () => {
    const s = createLineSplitter({ cols: 80, charset: 'utf-8', startLine: 1 })
    const lines = s.feed(Buffer.from('\x1b(Babc\r\n'), 1)
    expect(lines.map((l) => l.text)).toEqual(['abc'])
  })
  it('裸 ESC 后跟换行不会把整场会话吞掉', () => {
    const s = createLineSplitter({ cols: 80, charset: 'utf-8', startLine: 1 })
    const lines = s.feed(Buffer.from('\x1b\r\nhello\r\n'), 1)
    expect(lines.map((l) => l.text)).toEqual(['', 'hello'])
  })
  it('未终止的转义序列有长度上限，超限按普通字符吐出', () => {
    const s = createLineSplitter({ cols: 200, charset: 'utf-8', startLine: 1 })
    const lines = s.feed(Buffer.from(`\x1b[${'1;'.repeat(40)}xyz\r\n`), 1)
    expect(lines).toHaveLength(1)
    expect(lines[0]?.text).toContain('xyz')
  })
})

describe('连续 CR 幂等（真机：回车被回显一次 + 设备自发 CRLF）', () => {
  it('rp2# + \\r\\r\\n 只产出一条 rp2# 行，不产出空行', () => {
    const s = createLineSplitter({ cols: 80, charset: 'utf-8', startLine: 1 })
    const out = [...s.feed(Buffer.from('rp2#'), 1), ...s.feed(Buffer.from('\r\r\n'), 2)]
    expect(out.map((l) => l.text)).toEqual(['rp2#'])
  })
  it('跨 chunk 的 \\r + \\r\\n 同样幂等', () => {
    const s = createLineSplitter({ cols: 80, charset: 'utf-8', startLine: 1 })
    const out = [...s.feed(Buffer.from('cmd\r'), 1), ...s.feed(Buffer.from('\r\nout\r\n'), 2)]
    expect(out.map((l) => l.text)).toEqual(['cmd', 'out'])
  })
  it('进度条语义不受影响（孤立 CR 后跟内容仍重写）', () => {
    const s = createLineSplitter({ cols: 80, charset: 'utf-8', startLine: 1 })
    s.feed(Buffer.from('10%\r'), 1)
    const [line] = s.feed(Buffer.from('20%\r\n'), 2)
    expect(line?.text).toBe('20%')
  })
})
