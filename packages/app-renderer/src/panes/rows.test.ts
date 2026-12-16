import { describe, expect, it } from 'vitest'
import { buildScreenRows, sliceSpans } from './rows.js'
import type { TranscriptLine } from '@coterm/core/transcript/types'

const mk = (n: number, text: string, spans?: TranscriptLine['spans']): TranscriptLine => ({
  n,
  t: 1000 + n,
  text,
  raw: text,
  wrapped: false,
  kind: 'output',
  ...(spans === undefined ? {} : { spans }),
})

describe('屏幕行构建（行号/时间戳/高亮同一坐标系）', () => {
  it('短行一段；行号只在第一段出现', () => {
    const rows = buildScreenRows([mk(1, 'short'), mk(2, 'x'.repeat(20))], 10)
    expect(rows.map((r) => r.n)).toEqual([1, 2, null])
    expect(rows[1]?.t).toBe(1002)
    expect(rows[1]?.text).toBe('x'.repeat(10))
  })

  it('CJK 双宽：20 个汉字在 10 列下分成 4 行', () => {
    const rows = buildScreenRows([mk(1, '配'.repeat(20))], 10)
    expect(rows).toHaveLength(4)
    expect(rows.map((r) => r.n)).toEqual([1, null, null, null])
    expect(rows[0]?.text).toBe('配'.repeat(5))
  })

  it('高亮跨折行时被正确切片（每段只染自己那段字符）', () => {
    const line = mk(1, 'abcdefghij', [{ start: 3, end: 8, style: { fg: '#f00' } }])
    const rows = buildScreenRows([line], 4)
    expect(rows.map((r) => r.text)).toEqual(['abcd', 'efgh', 'ij'])
    expect(rows[0]?.spans).toEqual([{ start: 3, end: 4, style: { fg: '#f00' } }])
    expect(rows[1]?.spans).toEqual([{ start: 0, end: 4, style: { fg: '#f00' } }])
    expect(rows[2]?.spans).toEqual([])
  })

  it('高亮区段文本与规则匹配串逐字符一致（验收不变量）', () => {
    const text = '0000.0000.1001  xgei-0/2/0/1   UP        21        L1L2'
    const upStart = text.indexOf('UP')
    const rows = buildScreenRows([mk(1, text, [{ start: upStart, end: upStart + 2, style: { fg: '#0f0' } }])], 80)
    const span = rows[0]?.spans[0]
    expect(span).toBeDefined()
    expect(rows[0]?.text.slice(span!.start, span!.end)).toBe('UP')
  })

  it('sliceSpans 丢弃区间外与零宽 span', () => {
    expect(sliceSpans([{ start: 0, end: 0, style: {} }, { start: 10, end: 20, style: {} }], 0, 5)).toEqual([])
  })
})

describe('sliceSpans 重叠夹紧', () => {
  it('重叠 span 不产生重复文本区间', () => {
    const spans = [
      { start: 0, end: 10, style: {} },
      { start: 0, end: 10, style: {} },
      { start: 5, end: 15, style: {} },
    ]
    const out = sliceSpans(spans as never, 0, 20)
    // 完整重叠的去重；部分重叠保留剩余
    expect(out.map((s) => `${s.start}-${s.end}`)).toEqual(['0-10', '10-15'])
  })
})

describe('字节预处理：只剔除 IAC/NUL，保留全部 VT 语义', () => {
  it('OSC 标题（含 BEL）原样保留', async () => {
    const { filterBytes } = await import('./bytes.js')
    const input = new Uint8Array(Buffer.from('\x1b]0;root@h:~\x07[root@h ~]# ls\r\n', 'utf8'))
    const out = filterBytes(input)
    expect(out).not.toBeNull()
    expect(Buffer.from(out as Uint8Array).toString('utf8')).toBe('\x1b]0;root@h:~\x07[root@h ~]# ls\r\n')
  })

  it('剔除 IAC(0xff) 与 NUL，中文/颜色不受影响', async () => {
    const { filterBytes } = await import('./bytes.js')
    const input = new Uint8Array([0xff, ...Buffer.from('\x1b[32m中文\x1b[0m', 'utf8'), 0x00])
    const out = filterBytes(input)
    expect(Buffer.from(out as Uint8Array).toString('utf8')).toBe('\x1b[32m中文\x1b[0m')
  })

  it('纯文本零拷贝返回（性能）', async () => {
    const { filterBytes } = await import('./bytes.js')
    const input = new Uint8Array(Buffer.from('hello world', 'utf8'))
    expect(filterBytes(input)).toBe(input)
  })
})
