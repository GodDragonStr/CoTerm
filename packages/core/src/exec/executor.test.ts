import { describe, expect, it, vi } from 'vitest'
import { CommandExecutor, type CommandExecutorOptions } from './executor.js'
import { EventBus, type CotermEvent } from '../obs/events.js'
import { Metrics } from '../obs/metrics.js'
import { zteZxr10 } from '../device/profiles/zte-zxr10.js'
import type { LineKind, TranscriptLine } from '../transcript/types.js'

function harness(extra: Partial<CommandExecutorOptions> = {}) {
  const bus = new EventBus()
  const lines: Array<(l: TranscriptLine) => void> = []
  const io = {
    write: vi.fn(),
    onLine: (cb: (l: TranscriptLine) => void) => {
      lines.push(cb)
      return () => {}
    },
  }
  const ex = new CommandExecutor({ io, bus, metrics: new Metrics(), profile: zteZxr10, defaultTimeoutMs: 1000, ...extra })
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

describe('长任务异步执行与观测', () => {
  it('start 立即返回 cmdId，周期进度、snapshot 与 wait 可观测运行中任务', async () => {
    const { ex, io, feed, bus } = harness({ progressIntervalMs: 5 })
    const progress: Array<{ lineCount: number; lastLine?: string; elapsedMs: number }> = []
    bus.subscribe((e) => {
      if (e.type === 'command.progress') progress.push({ lineCount: e.lineCount, ...(e.lastLine === undefined ? {} : { lastLine: e.lastLine }), elapsedMs: e.elapsedMs })
    })
    const handle = ex.start('ping -c 100', { origin: 'agent', actor: { kind: 'ai', name: 'opencode' }, timeoutMs: 0 })
    expect(handle.cmdId).toBeTruthy()
    expect(io.write).toHaveBeenCalledWith('ping -c 100\r\n')
    expect(ex.snapshot(handle.cmdId)).toMatchObject({ status: 'running', lineCount: 0 })
    feed('ping -c 100', 'command')
    feed('reply from 1.1.1.1', 'output')
    await new Promise((r) => setTimeout(r, 30))
    const snap = await ex.wait(handle.cmdId, 5)
    expect(snap).toMatchObject({ status: 'running', lineCount: 2, lastLine: 'reply from 1.1.1.1' })
    expect(snap?.elapsedMs).toBeGreaterThanOrEqual(0)
    expect(progress.some((p) => p.lineCount === 2 && p.lastLine === 'reply from 1.1.1.1')).toBe(true)
    feed('rp2#', 'prompt')
    const r = await handle.done
    expect(r.timedOut).toBe(false)
    expect(ex.snapshot(handle.cmdId)?.status).toBe('ok')
  })

  it('timeoutMs=0 不自动超时，wait 立即取快照', async () => {
    const { ex, io, feed } = harness({ defaultTimeoutMs: 10, progressIntervalMs: 0 })
    const handle = ex.start('long-task', { origin: 'agent', timeoutMs: 0 })
    await new Promise((r) => setTimeout(r, 30))
    expect((await ex.wait(handle.cmdId, 0))?.status).toBe('running')
    expect(ex.cancel(handle.cmdId)).toBe(true)
    const r = await handle.done
    expect(r.cancelled).toBe(true)
    expect(io.write).toHaveBeenLastCalledWith('\x03')
    expect(ex.snapshot(handle.cmdId)?.status).toBe('cancelled')
    feed('rp2#', 'prompt')
  })

  it('wait 限时内完成返回 ok 快照', async () => {
    const { ex, feed } = harness({ progressIntervalMs: 0 })
    const handle = ex.start('show clock', { origin: 'agent' })
    const pending = ex.wait(handle.cmdId, 200)
    feed('rp2#', 'prompt')
    const snap = await pending
    expect(snap?.status).toBe('ok')
    expect(snap?.lineCount).toBe(1)
  })

  it('cancel 运行中命令发 Ctrl+C，排空提示符前不放行队列', async () => {
    const { ex, io, feed } = harness({ progressIntervalMs: 0 })
    const first = ex.start('ping', { origin: 'agent', timeoutMs: 0 })
    const second = ex.start('show clock', { origin: 'agent', timeoutMs: 0 })
    expect(io.write).toHaveBeenCalledTimes(1)
    expect(ex.cancel(first.cmdId)).toBe(true)
    expect(io.write).toHaveBeenLastCalledWith('\x03')
    expect((await first.done).cancelled).toBe(true)
    expect(io.write).toHaveBeenCalledTimes(2)
    feed('rp2#', 'prompt')
    expect(io.write).toHaveBeenLastCalledWith('show clock\r\n')
    feed('rp2#', 'prompt')
    await second.done
  })

  it('cancel 排队中命令直接移除并 settle 为 cancelled', async () => {
    const { ex, io, feed } = harness({ progressIntervalMs: 0 })
    const first = ex.start('ping', { origin: 'agent', timeoutMs: 0 })
    const second = ex.start('queued-cmd', { origin: 'agent', timeoutMs: 0 })
    expect(ex.cancel(second.cmdId)).toBe(true)
    const r2 = await second.done
    expect(r2.cancelled).toBe(true)
    expect(ex.snapshot(second.cmdId)?.status).toBe('cancelled')
    expect(io.write).not.toHaveBeenCalledWith('queued-cmd\r\n')
    expect(ex.cancel('missing')).toBe(false)
    expect(await ex.wait('missing', 0)).toBeUndefined()
    feed('rp2#', 'prompt')
    await first.done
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
