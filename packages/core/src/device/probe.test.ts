import { describe, expect, it, vi } from 'vitest'
import { parseDeviceClock, probeCapabilities } from './probe.js'
import { zteZxr10 } from './profiles/zte-zxr10.js'
import type { CommandResult } from '../exec/executor.js'

function result(command: string, extra: Partial<CommandResult> = {}): CommandResult {
  return { cmdId: 'c', command, startedAt: 0, endedAt: 1, lines: [], timedOut: false, ...extra }
}

describe('parseDeviceClock', () => {
  it('解析实测格式（UTC）', () => {
    expect(parseDeviceClock('16:34:28 UTC Tue Nov 17 2026')).toBe(Date.UTC(2026, 10, 17, 16, 34, 28))
  })
  it('非法输入返回 undefined', () => {
    expect(parseDeviceClock('rp2#')).toBeUndefined()
  })
  it('允许首尾空白', () => {
    expect(parseDeviceClock('  16:34:28 UTC Tue Nov 17 2026  ')).toBe(Date.UTC(2026, 10, 17, 16, 34, 28))
  })
})

describe('probeCapabilities', () => {
  it('terminal length 0 成功即采用', async () => {
    const send = vi.fn().mockResolvedValue(result('terminal length 0'))
    const snap = await probeCapabilities({ send } as never, zteZxr10)
    expect(snap.pagingDisable).toEqual({ cmd: 'terminal length 0', ok: true })
  })
  it('首个候选报错则尝试下一个', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(result('terminal length 0', { errorCode: '140303' }))
      .mockResolvedValueOnce(result('screen-length 0 temporary'))
      .mockResolvedValue(result('ok'))
    const snap = await probeCapabilities({ send } as never, zteZxr10)
    expect(snap.pagingDisable).toEqual({ cmd: 'screen-length 0 temporary', ok: true })
  })
  it('全部候选失败时 pagingDisable 省略（交给分页驱动器兜底）', async () => {
    const send = vi.fn().mockResolvedValue(result('x', { errorCode: '140303' }))
    const snap = await probeCapabilities({ send } as never, zteZxr10)
    expect(snap.pagingDisable).toBeUndefined()
  })
  it('设备时钟偏差写入快照（UTC 设备 vs 固定本地时间）', async () => {
    const send = vi.fn().mockImplementation(async (cmd: string) => {
      if (cmd === 'show clock') {
        return result(cmd, {
          lines: [{ n: 1, t: 0, text: '16:34:28 UTC Tue Nov 17 2026', raw: '', wrapped: false, kind: 'output' }],
        })
      }
      return result(cmd)
    })
    const snap = await probeCapabilities({ send } as never, zteZxr10, () => Date.UTC(2026, 10, 17, 16, 34, 30))
    expect(snap.deviceClockSkewMs).toBe(-2000)
  })
  it('宽度与过滤模板按档案首选项记录', async () => {
    const send = vi.fn().mockResolvedValue(result('ok'))
    const snap = await probeCapabilities({ send } as never, zteZxr10)
    expect(snap.widthCmd?.template).toBe('terminal width {cols}')
    expect(snap.filter?.template).toBe('| include {pattern}')
  })
})
