import { describe, expect, it, vi } from 'vitest'
import { CommandExecutor } from './executor.js'
import { EventBus, type CotermEvent } from '../obs/events.js'
import { Metrics } from '../obs/metrics.js'
import { zteZxr10 } from '../device/profiles/zte-zxr10.js'
import type { LineKind, TranscriptLine } from '../transcript/types.js'

function harness() {
  const bus = new EventBus()
  const lines: Array<(l: TranscriptLine) => void> = []
  const io = {
    write: vi.fn(),
    onLine: (cb: (l: TranscriptLine) => void) => {
      lines.push(cb)
      return () => {}
    },
  }
  const ex = new CommandExecutor({ io, bus, metrics: new Metrics(), profile: zteZxr10, defaultTimeoutMs: 1000 })
  let n = 0
  const feed = (text: string, kind: LineKind) => {
    const line: TranscriptLine = { n: ++n, t: Date.now(), text, raw: text, wrapped: false, kind }
    lines.forEach((cb) => cb(line))
  }
  return { ex, io, feed, bus }
}

describe('CommandExecutor', () => {
  it('命令回显归属该 cmdId，遇提示符结束', async () => {
    const { ex, io, feed } = harness()
    const p = ex.send('show clock', { origin: 'user' })
    expect(io.write).toHaveBeenCalledWith('show clock\r\n')
    feed('show clock', 'command')
    feed('16:34:28 UTC Tue Nov 17 2026', 'output')
    feed('rp2#', 'prompt')
    const r = await p
    expect(r.lines.map((l) => l.text)).toEqual(['show clock', '16:34:28 UTC Tue Nov 17 2026', 'rp2#'])
    expect(r.errorCode).toBeUndefined()
  })
  it('超时返回 timedOut', async () => {
    const { ex } = harness()
    const r = await ex.send('show clock', { origin: 'user', timeoutMs: 50 })
    expect(r.timedOut).toBe(true)
  })
  it('错误行提取错误码', async () => {
    const { ex, feed } = harness()
    const p = ex.send('screen-length 0', { origin: 'user' })
    feed('screen-length 0', 'command')
    feed("%Error 140303: Invalid input detected at '^' marker.", 'error')
    feed('rp2#', 'prompt')
    expect((await p).errorCode).toBe('140303')
  })
  it('无 pending 命令时的行不进任何 CommandResult', async () => {
    const { ex, feed } = harness()
    const unsolicited: TranscriptLine[] = []
    ex.onUnsolicitedLine((l) => unsolicited.push(l))
    feed('%LINK-3-UPDOWN: Gi0/1 down', 'output')
    expect(unsolicited).toHaveLength(1)
    expect(unsolicited[0]?.cmdId).toBeUndefined()
  })
  it('审计事件带 origin', async () => {
    const { ex, feed, bus } = harness()
    const sent: CotermEvent[] = []
    bus.subscribe((e) => {
      if (e.type === 'command.sent') sent.push(e)
    })
    const p = ex.send('show version', { origin: 'automation' })
    feed('rp2#', 'prompt')
    await p
    const event = sent[0] as Extract<CotermEvent, { type: 'command.sent' }>
    expect(event.origin).toBe('automation')
    expect(event.command).toBe('show version')
  })
  it('pending 期间暴露 currentCommand 供行分类使用', async () => {
    const { ex, feed } = harness()
    expect(ex.currentCommand).toBeUndefined()
    const p = ex.send('show version', { origin: 'user' })
    expect(ex.currentCommand).toBe('show version')
    feed('rp2#', 'prompt')
    await p
    expect(ex.currentCommand).toBeUndefined()
  })
  it('并发调用按顺序排队执行', async () => {
    const { ex, feed } = harness()
    const first = ex.send('show version', { origin: 'user' })
    const second = ex.send('show clock', { origin: 'user' })
    feed('rp2#', 'prompt')
    await first
    feed('rp2#', 'prompt')
    const r2 = await second
    expect(r2.command).toBe('show clock')
  })
})

describe('超时后的排水（drain）语义', () => {
  it('超时后不立刻启动下一条命令，等提示符到达再放行', async () => {
    const { ex, io, feed } = harness()
    const first = ex.send('slow-cmd', { origin: 'user', timeoutMs: 30 })
    const second = ex.send('next-cmd', { origin: 'user' })
    const r1 = await first
    expect(r1.timedOut).toBe(true)
    // 仍在排水：下一条命令不能被发出去
    expect(io.write).toHaveBeenCalledTimes(1)
    expect(io.write).toHaveBeenLastCalledWith('slow-cmd\r\n')
    // 迟到的输出属于上一条，不能算给 next-cmd
    feed('late output of slow-cmd', 'output')
    feed('rp2#', 'prompt')
    await new Promise((r) => setTimeout(r, 10))
    expect(io.write).toHaveBeenLastCalledWith('next-cmd\r\n')
    const r2 = await second
    expect(r2.lines.map((l) => l.text)).toEqual([])
  })

  it('设备一直不回提示符时排水有上限，不能永久卡住队列', async () => {
    const bus = new EventBus()
    const lines: Array<(l: any) => void> = []
    const io = { write: vi.fn(), onLine: (cb: any) => { lines.push(cb); return () => {} } }
    const ex = new CommandExecutor({ io, bus, metrics: new Metrics(), profile: zteZxr10, defaultTimeoutMs: 20, drainTimeoutMs: 40 })
    await ex.send('hang', { origin: 'user' })
    const second = ex.send('next', { origin: 'user' })
    await new Promise((r) => setTimeout(r, 80))
    expect(io.write).toHaveBeenLastCalledWith('next\r\n')
    lines.forEach((cb) => cb({ n: 1, t: 0, text: 'rp2#', raw: 'rp2#', wrapped: false, kind: 'prompt' }))
    await second
  })

  it('排水期间到达的行进入 unsolicited，不带 cmdId', async () => {
    const { ex, feed } = harness()
    const unsolicited: any[] = []
    ex.onUnsolicitedLine((l) => unsolicited.push(l))
    await ex.send('slow', { origin: 'user', timeoutMs: 20 })
    feed('late line', 'output')
    expect(unsolicited.some((l) => l.text === 'late line')).toBe(true)
    expect(unsolicited.every((l) => l.cmdId === undefined)).toBe(true)
  })
})

describe('用户输入的审计（I3）', () => {
  it('submitInput 生成 cmdId 并发出 origin=user 的 command.sent，但不重复写设备', () => {
    const { ex, io, bus } = harness()
    const sent: any[] = []
    bus.subscribe((e) => {
      if (e.type === 'command.sent') sent.push(e)
    })
    const { cmdId } = ex.submitInput('show clock')
    expect(cmdId).toMatch(/[0-9a-f-]{36}/)
    expect(sent[0]).toMatchObject({ command: 'show clock', origin: 'user' })
    expect(io.write).not.toHaveBeenCalled()
    expect(ex.inputCommand).toBe('show clock')
  })

  it('提示符到达后清除输入命令状态', () => {
    const { ex, feed } = harness()
    ex.submitInput('show clock')
    feed('rp2#', 'prompt')
    expect(ex.inputCommand).toBeUndefined()
  })
})
