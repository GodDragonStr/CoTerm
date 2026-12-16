import { describe, expect, it } from 'vitest'
import { PasteSession } from './session-paste.js'


describe('大段粘贴', () => {
  it('行结束符统一为 \\r', async () => {
    const out: string[] = []
    const p = new PasteSession('a\nb\r\nc', { send: (d) => out.push(d), intervalMs: 0 })
    await new Promise<void>((resolve) => p.start(() => { if (p.done) resolve() }))
    expect(out.join('')).toBe('a\rb\rc')
  })

  it('按块发送，且不会把一条命令劈成两半', async () => {
    const chunks: string[] = []
    const p = new PasteSession('aaa\rbbb\rccc\r', { send: (d) => chunks.push(d), chunkSize: 5, intervalMs: 0 })
    await new Promise<void>((resolve) => p.start(() => { if (p.done) resolve() }))
    // 每块都在 \r 边界结束
    expect(chunks.every((c) => c.endsWith('\r'))).toBe(true)
    expect(chunks.join('')).toBe('aaa\rbbb\rccc\r')
  })

  it('可以中途取消，取消后不再发送', async () => {
    const chunks: string[] = []
    const p = new PasteSession('aaaa\rbbbb\rcccc\r', { send: (d) => chunks.push(d), chunkSize: 5, intervalMs: 5 })
    p.start()
    await new Promise((r) => setTimeout(r, 8))
    p.cancel()
    const count = chunks.length
    await new Promise((r) => setTimeout(r, 30))
    expect(p.done).toBe(true)
    expect(chunks.length).toBe(count) // 取消后不再增长
  })

  it('10w 行大粘贴：快速完整发送且可取消', async () => {
    const lines = Array.from({ length: 100_000 }, (_, i) => `cmd_${i}`)
    const text = lines.join('\n') + '\n'
    const sent: string[] = []
    let chunks = 0
    const p = new PasteSession(text, {
      send: (d) => {
        sent.push(d)
        chunks += 1
      },
      chunkSize: 8192,
      intervalMs: 0,
    })
    const started = Date.now()
    await new Promise<void>((resolve) => p.start((s, total) => { if (s === total) resolve() }))
    const elapsed = Date.now() - started
    expect(p.done).toBe(true)
    expect(sent.join('')).toBe(text.replace(/\n/g, '\r'))
    expect(chunks).toBeGreaterThan(10)
    expect(chunks).toBeLessThan(500)
    expect(elapsed).toBeLessThan(5000)

    // 中途取消：大文本也能立即停止
    const partial: string[] = []
    const p2 = new PasteSession(text, { send: (d) => partial.push(d), chunkSize: 1024, intervalMs: 5 })
    p2.start()
    await new Promise((r) => setTimeout(r, 20))
    p2.cancel()
    const count = partial.length
    await new Promise((r) => setTimeout(r, 30))
    expect(p2.done).toBe(true)
    expect(partial.length).toBe(count)
    expect(count).toBeGreaterThan(0)
    expect(count).toBeLessThan(chunks * 2)
  })
})
