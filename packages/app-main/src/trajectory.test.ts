import { describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventBus } from '@coterm/core/obs/events'
import { TrajectoryService } from './trajectory.js'

function service(): { svc: TrajectoryService; bus: EventBus } {
  const bus = new EventBus()
  const svc = new TrajectoryService({ bus })
  return { svc, bus }
}

describe('TrajectoryService', () => {
  it('把会话/命令/审批/文件事件规整为轨迹，并支持查询', () => {
    const { svc, bus } = service()
    bus.emit({ type: 'session.started', traceId: 's1', sessionId: 's1', deviceId: 'd1', protocol: 'ssh', t: 1 })
    bus.emit({ type: 'command.sent', traceId: 'c1', sessionId: 's1', cmdId: 'c1', command: 'show version', origin: 'agent', actor: { kind: 'ai', name: 'oc' }, t: 2 })
    bus.emit({ type: 'command.done', traceId: 'c1', cmdId: 'c1', ms: 5, timedOut: false })
    bus.emit({ type: 'command.sent', traceId: 'c2', sessionId: 's1', cmdId: 'c2', command: 'reload', origin: 'agent', actor: { kind: 'ai', name: 'oc' }, t: 3 })
    bus.emit({ type: 'command.pending_approval', traceId: 'a1', sessionId: 's1', approvalId: 'a1', command: 'reload', actor: { kind: 'ai' }, reason: 'dangerous', expiresAt: 9, t: 4 })
    bus.emit({ type: 'file.upload', traceId: 's1', sessionId: 's1', remotePath: '/a.txt', bytes: 10, t: 5 })
    bus.emit({ type: 'session.closed', traceId: 's1', sessionId: 's1', reason: 'user', t: 6 })

    expect(svc.query({ kinds: ['command'] })).toHaveLength(2)
    expect(svc.query({ deviceId: 'd1', kinds: ['command'], q: 'reload' })).toHaveLength(1)
    expect(svc.query({ kinds: ['file'] })).toHaveLength(1)
    expect(svc.query({ q: 'a.txt' })[0]?.op).toBe('upload')
    // command.done 通过 cmdId 关联回会话 → 可按设备查到
    expect(svc.query({ deviceId: 'd1', kinds: ['command.done'] })).toHaveLength(1)
  })

  it('摘要统计：按类型计数、命令 Top、文件路径 Top、错误码', () => {
    const { svc, bus } = service()
    bus.emit({ type: 'session.started', traceId: 's1', sessionId: 's1', deviceId: 'd1', protocol: 'ssh', t: 1 })
    bus.emit({ type: 'command.sent', traceId: 'c1', sessionId: 's1', cmdId: 'c1', command: 'show clock', origin: 'user', t: 2 })
    bus.emit({ type: 'command.sent', traceId: 'c2', sessionId: 's1', cmdId: 'c2', command: 'show clock', origin: 'user', t: 3 })
    bus.emit({ type: 'command.done', traceId: 'c2', cmdId: 'c2', ms: 3, timedOut: false, errorCode: '140303' })
    bus.emit({ type: 'file.download', traceId: 's1', sessionId: 's1', remotePath: '/a.txt', bytes: 7, t: 4 })

    const s = svc.summary()
    expect(s.byKind['command']).toBe(2)
    expect(s.byKind['file']).toBe(1)
    expect(s.topCommands[0]).toEqual({ command: 'show clock', count: 2 })
    expect(s.topPaths[0]).toEqual({ path: '/a.txt', count: 1 })
    expect(s.errors[0]).toEqual({ code: '140303', count: 1 })
  })

  it('活动图谱：意图/泳道/图谱节点关系（服务层）', () => {
    const { svc, bus } = service()
    bus.emit({ type: 'session.started', traceId: 's1', sessionId: 's1', deviceId: 'd1', protocol: 'ssh', t: 1 })
    bus.emit({ type: 'command.sent', traceId: 'c1', sessionId: 's1', cmdId: 'c1', command: 'ping 1.1.1.1', origin: 'user', t: 2 })
    bus.emit({ type: 'file.upload', traceId: 's1', sessionId: 's1', remotePath: '/tmp/a.cfg', bytes: 9, t: 3 })
    const intents = svc.activityIntents()
    expect(intents.some((i) => i.category === 'troubleshoot')).toBe(true)
    expect(intents.some((i) => i.category === 'config-deploy')).toBe(true)
    const lanes = svc.activitySwimlanes({}, { deviceNames: { d1: '设备一' } })
    expect(lanes).toHaveLength(1)
    expect(lanes[0]?.label).toContain('设备一')
    const graph = svc.activityGraph()
    expect(graph.nodes.some((n) => n.kind === 'session')).toBe(true)
    expect(graph.edges.length).toBeGreaterThan(0)
  })

  it('loadFromDiskSync 恢复历史并续写 seq', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'coterm-traj-'))
    const file = join(dir, 'trajectory.jsonl')
    const lines = [
      { seq: 1, t: 1, kind: 'session.start', sessionId: 's1', deviceId: 'd1' },
      { seq: 2, t: 2, kind: 'command', sessionId: 's1', deviceId: 'd1', command: 'ls' },
    ]
    await writeFile(file, lines.map((x) => JSON.stringify(x)).join('\n') + '\nnot-json-half-line\n', 'utf8')
    const bus = new EventBus()
    const svc = new TrajectoryService({ bus, filePath: file })
    expect(svc.loadFromDiskSync()).toBe(2)
    expect(svc.query()).toHaveLength(2)
    bus.emit({ type: 'command.sent', traceId: 'c3', sessionId: 's1', cmdId: 'c3', command: 'pwd', origin: 'user', t: 3 })
    const all = svc.query()
    expect(all[all.length - 1]?.seq).toBe(3)
    await rm(dir, { recursive: true, force: true })
  })
})
