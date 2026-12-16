// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { act } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { LineTerminal } from './LineTerminal.js'
import type { TranscriptLine } from '@coterm/core/transcript/types'

const line = (n: number, text: string): TranscriptLine => ({ n, t: 1_700_000_000_000 + n, text, raw: text, wrapped: false, kind: 'output' })

globalThis.ResizeObserver = class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
} as unknown as typeof ResizeObserver

afterEach(() => cleanup())

const flushFrame = async (): Promise<void> => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 40))
  })
}

function mount(): { pushLines: (l: TranscriptLine[]) => void; pushPartial: (t: string) => void } {
  let onLinesFn: ((l: TranscriptLine[]) => void) | undefined
  let onPartialFn: ((t: string) => void) | undefined
  ;(window as unknown as { coterm: unknown }).coterm = {
    replayLines: async () => [],
    onLines: (_id: string, cb: (l: TranscriptLine[]) => void) => {
      onLinesFn = cb
      return () => {}
    },
    onPartial: (_id: string, cb: (t: string) => void) => {
      onPartialFn = cb
      return () => {}
    },
  }
  render(<LineTerminal sessionId="s1" onData={() => {}} />)
  return { pushLines: (l) => act(() => onLinesFn?.(l)), pushPartial: (t) => act(() => onPartialFn?.(t)) }
}

describe('LineTerminal（自绘行式终端）', () => {
  it('行号与文字画在同一行，data-line 可直接对照', async () => {
    const { pushLines } = mount()
    pushLines([line(1, 'first'), line(2, 'second')])
    await flushFrame()
    const rows = screen.getAllByTestId('screen-row')
    expect(rows[0]?.getAttribute('data-line')).toBe('1')
    expect(rows[1]?.getAttribute('data-line')).toBe('2')
    expect(rows[0]?.textContent).toContain('1')
    expect(rows[0]?.textContent).toContain('first')
  })

  it('当前输入行作为独立行实时显示', async () => {
    const { pushPartial } = mount()
    pushPartial('sho isis')
    await flushFrame()
    expect(screen.getByTestId('partial-row').textContent).toContain('sho isis')
  })

  it('高亮 span 渲染成带 data-span 的元素，文本与规则匹配串一致', async () => {
    const { pushLines } = mount()
    const text = 'xgei-0/2/0/1   UP   21'
    const start = text.indexOf('UP')
    pushLines([{ ...line(1, text), spans: [{ start, end: start + 2, style: { fg: '#0f0' } }] }])
    await flushFrame()
    const span = screen.getByText('UP')
    expect(span.getAttribute('data-span')).toBe('UP')
  })
})
