import { describe, expect, it } from 'vitest'
import { buildActivityGraph, buildSwimlanes, inferIntents } from './activity.js'
import type { TrajectoryEvent } from './trajectory.js'

function ev(seq: number, over: Partial<TrajectoryEvent>): TrajectoryEvent {
  return { seq, t: 1_000 + seq, sessionId: 's1', kind: 'command', ...over } as TrajectoryEvent
}

describe('activity intents', () => {
  it('配置下发：configure 命令 + 上传 .cfg → config-deploy（不重复报文件传输）', () => {
    const events = [
      ev(1, { kind: 'session.start', deviceId: 'd1' }),
      ev(2, { command: 'configure terminal' }),
      ev(3, { kind: 'file', op: 'upload', path: '/tmp/a.cfg', bytes: 10 }),
    ]
    const intents = inferIntents(events)
    const cats = intents.map((i) => i.category)
    expect(cats).toContain('config-deploy')
    expect(cats).not.toContain('file-transfer')
    const it0 = intents.find((i) => i.category === 'config-deploy')
    expect(it0?.eventSeqs).toContain(2)
    expect(it0?.eventSeqs).toContain(3)
    expect(it0?.confidence).toBeGreaterThan(0.5)
  })

  it('日志采集：tail 日志 + 下载 .log → log-collect', () => {
    const events = [
      ev(1, { kind: 'session.start', deviceId: 'd1' }),
      ev(2, { command: 'tail -n 200 /var/log/messages' }),
      ev(3, { kind: 'file', op: 'download', path: '/tmp/messages.log' }),
    ]
    const intents = inferIntents(events)
    expect(intents.some((i) => i.category === 'log-collect')).toBe(true)
  })

  it('无具体规则 → 退化为通用终端命令操作', () => {
    const events = [ev(1, { command: 'ls -la' }), ev(2, { command: 'pwd' })]
    const intents = inferIntents(events)
    expect(intents).toHaveLength(1)
    expect(intents[0].category).toBe('generic')
  })
})

describe('activity graph', () => {
  it('节点/关系：会话、命令、文件路径枢纽、意图；command.done 回填耗时', () => {
    const events = [
      ev(1, { kind: 'session.start', deviceId: 'd1' }),
      ev(2, { command: 'echo hi' }),
      ev(3, { kind: 'command.done', ms: 7 }),
      ev(4, { kind: 'file', op: 'upload', path: '/tmp/a.cfg' }),
      ev(5, { kind: 'file', op: 'download', path: '/tmp/a.cfg' }),
      ev(6, { kind: 'approval', decision: 'command.approved', command: 'echo hi' }),
    ]
    const g = buildActivityGraph(events, { deviceNames: { d1: '设备一' } })
    const byId = new Map(g.nodes.map((n) => [n.id, n]))
    expect(byId.get('session:s1')?.label).toBe('设备一')
    expect(byId.get('ev:2')?.kind).toBe('command')
    expect(byId.get('ev:2')?.ms).toBe(7)
    expect(byId.get('path:/tmp/a.cfg')?.kind).toBe('file')
    expect(g.edges.some((e) => e.kind === 'context' && e.from === 'session:s1' && e.to === 'ev:2')).toBe(true)
    expect(g.edges.some((e) => e.kind === 'sequence' && e.from === 'ev:2' && e.to === 'ev:4')).toBe(true)
    expect(g.edges.some((e) => e.kind === 'file' && e.from === 'ev:4' && e.to === 'path:/tmp/a.cfg')).toBe(true)
    expect(g.edges.some((e) => e.kind === 'approval' && e.from === 'ev:6' && e.to === 'ev:2')).toBe(true)
    const intent = g.nodes.find((n) => n.kind === 'intent')
    expect(intent).toBeDefined()
    expect(g.edges.some((e) => e.kind === 'intent')).toBe(true)
  })
})

describe('external activity sources', () => {
  it('Git/Dagu/PostgreSQL 外部活动并入图谱泳道与意图', () => {
    const external = [
      {
        id: 'git:abc123',
        source: 'git' as const,
        laneId: 'git:/repo/coterm',
        laneLabel: 'Git · coterm',
        t: 2_000,
        actor: { kind: 'human' as const, name: 'Dev' },
        context: 'Git · coterm',
        operation: 'commit',
        label: 'abc123 feat: add graph',
        ref: 'abc123',
        metrics: { files: 2, insertions: 10, deletions: 1 },
      },
      {
        id: 'git:def456',
        source: 'git' as const,
        laneId: 'git:/repo/coterm',
        laneLabel: 'Git · coterm',
        t: 2_100,
        context: 'Git · coterm',
        operation: 'commit',
        label: 'def456 test: cover sources',
        ref: 'def456',
      },
      {
        id: 'dagu:deploy:run-1',
        source: 'dagu' as const,
        laneId: 'dagu:deploy',
        laneLabel: 'Dagu · deploy',
        t: 3_000,
        endT: 3_500,
        context: 'Dagu · deploy',
        operation: 'run',
        label: 'deploy · succeeded',
        ref: 'run-1',
        status: 'succeeded',
        durationMs: 500,
      },
      {
        id: 'postgres:coterm:42:4000',
        source: 'postgres' as const,
        laneId: 'postgres:coterm',
        laneLabel: 'PostgreSQL · coterm',
        t: 4_000,
        context: 'PostgreSQL · coterm',
        operation: 'SELECT',
        label: 'select * from jobs',
        ref: '42',
        status: 'active',
      },
    ]
    const events = [ev(1, { kind: 'session.start', sessionId: 's1', deviceId: 'd1' }), ev(2, { sessionId: 's1', command: 'show clock' })]
    const g = buildActivityGraph(events, { external })
    expect(g.nodes.some((n) => n.kind === 'external' && n.source === 'git')).toBe(true)
    expect(g.nodes.some((n) => n.id === 'lane:dagu:deploy' && n.label === 'Dagu · deploy')).toBe(true)
    expect(g.edges.some((e) => e.kind === 'sequence' && e.from === 'ext:git:abc123' && e.to === 'ext:git:def456')).toBe(true)
    expect(g.edges.some((e) => e.kind === 'context' && e.label === 'postgres')).toBe(true)
    expect(g.intents.some((i) => i.source === 'git' && i.category === 'code-change')).toBe(true)
    expect(g.intents.some((i) => i.source === 'dagu' && i.category === 'workflow-run')).toBe(true)
    expect(g.intents.some((i) => i.source === 'postgres' && i.category === 'db-activity')).toBe(true)
    const lanes = buildSwimlanes(events, { external })
    expect(lanes.some((l) => l.source === 'terminal')).toBe(true)
    const gitLane = lanes.find((l) => l.source === 'git')
    expect(gitLane?.items[0]?.kind).toBe('external')
    expect(gitLane?.intents.length).toBeGreaterThan(0)
    expect(inferIntents(events, { external }).some((i) => i.category === 'code-change')).toBe(true)
  })
})

describe('activity swimlanes', () => {
  it('每个会话一条泳道，包含命令/文件/审批活动与意图', () => {
    const events = [
      ev(1, { kind: 'session.start', sessionId: 's1', deviceId: 'd1' }),
      ev(2, { sessionId: 's1', deviceId: 'd1', command: 'show clock' }),
      ev(3, { kind: 'file', sessionId: 's1', deviceId: 'd1', op: 'upload', path: '/tmp/x.txt' }),
      ev(4, { kind: 'session.start', sessionId: 's2', deviceId: 'd2', t: 2_000 }),
      ev(5, { sessionId: 's2', deviceId: 'd2', command: 'ping 1.1.1.1', t: 2_001 }),
    ]
    const lanes = buildSwimlanes(events, { deviceNames: { d1: '设备一', d2: '设备二' } })
    expect(lanes).toHaveLength(2)
    const l1 = lanes.find((l) => l.sessionId === 's1')
    expect(l1?.label).toContain('设备一')
    expect(l1?.items.some((i) => i.kind === 'command')).toBe(true)
    expect(l1?.items.some((i) => i.kind === 'file' && i.operation === 'upload')).toBe(true)
    expect(l1?.intents.length).toBeGreaterThan(0)
    const l2 = lanes.find((l) => l.sessionId === 's2')
    expect(l2?.intents.some((i) => i.category === 'troubleshoot')).toBe(true)
  })
})
