import { describe, expect, it, vi } from 'vitest'
import { IdleWatchdog } from './watchdog.js'

describe('IdleWatchdog', () => {
  it('发过命令后长静默报疑似断开', () => {
    const stale: number[] = []
    let now = 0
    const wd = new IdleWatchdog({ idleMs: 1000, onStale: (ms) => stale.push(ms), clock: () => now })
    wd.noteActivity()
    wd.notePendingCommand()
    now = 1500
    wd.tick(now)
    expect(stale).toEqual([1500])
  })
  it('纯空闲（无 pending 命令）不报', () => {
    const stale: number[] = []
    let now = 0
    const wd = new IdleWatchdog({ idleMs: 1000, onStale: (ms) => stale.push(ms), clock: () => now })
    wd.noteActivity()
    now = 5000
    wd.tick(now)
    expect(stale).toEqual([])
  })
  it('只报一次，避免刷屏', () => {
    let now = 0
    const onStale = vi.fn()
    const wd = new IdleWatchdog({ idleMs: 1000, onStale, clock: () => now })
    wd.noteActivity()
    wd.notePendingCommand()
    now = 2000
    wd.tick(now)
    now = 3000
    wd.tick(now)
    expect(onStale).toHaveBeenCalledTimes(1)
  })
  it('有活动即复位', () => {
    let now = 0
    const onStale = vi.fn()
    const wd = new IdleWatchdog({ idleMs: 1000, onStale, clock: () => now })
    wd.noteActivity()
    wd.notePendingCommand()
    now = 900
    wd.noteActivity()
    now = 1500
    wd.tick(now)
    expect(onStale).not.toHaveBeenCalled()
  })
  it('命令完成后不再视为 pending', () => {
    let now = 0
    const onStale = vi.fn()
    const wd = new IdleWatchdog({ idleMs: 1000, onStale, clock: () => now })
    wd.noteActivity()
    wd.notePendingCommand()
    wd.noteCommandDone()
    now = 5000
    wd.tick(now)
    expect(onStale).not.toHaveBeenCalled()
  })
})
