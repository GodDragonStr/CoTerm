import { appendFile, mkdir } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { CotermEvent, EventBus } from '@coterm/core/obs/events'
import { buildActivityGraph, buildSwimlanes, inferIntents, type ActivityGraph, type ActivityIntent, type ActivityOptions, type ActivitySwimlane } from './activity.js'

export type TrajectoryKind = 'session.start' | 'session.end' | 'command' | 'command.done' | 'approval' | 'file'

export interface TrajectoryEvent {
  seq: number
  t: number
  kind: TrajectoryKind
  sessionId: string
  deviceId?: string
  protocol?: string
  host?: string
  port?: number
  user?: string
  command?: string
  actor?: { kind: string; name?: string; intent?: string }
  origin?: string
  timedOut?: boolean
  errorCode?: string
  ms?: number
  op?: string
  path?: string
  bytes?: number
  decision?: string
  reason?: string
}

export interface TrajectoryQuery {
  deviceId?: string
  kinds?: TrajectoryKind[]
  since?: number
  until?: number
  /** 关键字：匹配命令或路径（大小写不敏感）。 */
  q?: string
  limit?: number
}

export interface TrajectorySummary {
  total: number
  byKind: Record<string, number>
  topCommands: Array<{ command: string; count: number }>
  errors: Array<{ code: string; count: number }>
  topPaths: Array<{ path: string; count: number }>
  firstAt: number | null
  lastAt: number | null
  hourly: number[]
}

export interface TrajectoryServiceOptions {
  bus: EventBus
  /** 落盘文件；缺省仅内存。 */
  filePath?: string
  cap?: number
  now?: () => number
  /** 是否记录轨迹（隐私开关 COTERM_TRAJECTORY=0）。 */
  enabled?: boolean
}

function redactCommand(command: string): string {
  return command.replace(/(\b(?:password|passwd|passphrase|secret)\b)(\s+(?:\d+\s+)?)(\S+)/gi, '$1$2***')
}

function bump(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1)
}
function topEntries(map: Map<string, number>, n: number): Array<[string, number]> {
  return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n)
}

/**
 * 轨迹捕捉（AI 感知器）：订阅结构化事件总线，把"人/Agent 在终端里做了什么"
 * （会话、命令、审批、文件交互）规整为可查询轨迹，并 append-only 落盘。
 */
export class TrajectoryService {
  private seq = 0
  private readonly buf: TrajectoryEvent[] = []
  private readonly cap: number
  private readonly filePath: string | undefined
  private readonly now: () => number
  private readonly sessionDevice = new Map<string, string>()
  private readonly cmdSession = new Map<string, string>()
  private readonly enabled: boolean
  private writeQueue: Promise<void> = Promise.resolve()
  private readonly unsub: () => void

  constructor(o: TrajectoryServiceOptions) {
    this.cap = o.cap ?? 50_000
    this.filePath = o.filePath
    this.now = o.now ?? Date.now
    this.enabled = o.enabled ?? true
    this.unsub = this.enabled ? o.bus.subscribe((e) => this.ingest(e)) : () => {}
  }

  dispose(): void {
    this.unsub()
  }

  /**
   * 启动时从 trajectory.jsonl 恢复历史（跨重启；坏行忽略，按 seq 去重）。
   * 返回恢复的事件数。
   */
  loadFromDiskSync(): number {
    const path = this.filePath
    if (!this.enabled || path === undefined) return 0
    let text: string
    try {
      text = readFileSync(path, 'utf8')
    } catch {
      return 0
    }
    const bySeq = new Map<number, TrajectoryEvent>()
    for (const line of text.split('\n')) {
      const s = line.trim()
      if (s === '') continue
      try {
        const v = JSON.parse(s) as TrajectoryEvent
        if (typeof v.seq === 'number' && typeof v.t === 'number' && typeof v.kind === 'string' && typeof v.sessionId === 'string') {
          bySeq.set(v.seq, v)
        }
      } catch {
        // 忽略半行/坏行
      }
    }
    const list = [...bySeq.values()].sort((a, b) => a.seq - b.seq)
    const tail = list.length > this.cap ? list.slice(list.length - this.cap) : list
    this.buf.length = 0
    this.buf.push(...tail)
    this.seq = tail.length > 0 ? (tail[tail.length - 1]?.seq ?? 0) : 0
    for (const e of tail) {
      if (e.deviceId !== undefined && e.deviceId !== '') this.sessionDevice.set(e.sessionId, e.deviceId)
    }
    return tail.length
  }

  private push(ev: Omit<TrajectoryEvent, 'seq' | 't'> & { t?: number }): void {
    if (!this.enabled) return
    const safe = ev.command === undefined ? ev : { ...ev, command: redactCommand(ev.command) }
    const record: TrajectoryEvent = { seq: this.seq + 1, t: safe.t ?? this.now(), ...safe } as TrajectoryEvent
    this.seq += 1
    this.buf.push(record)
    if (this.buf.length > this.cap) this.buf.splice(0, this.buf.length - this.cap)
    const path = this.filePath
    if (path !== undefined) {
      const line = `${JSON.stringify(record)}\n`
      this.writeQueue = this.writeQueue
        .then(async () => {
          await mkdir(dirname(path), { recursive: true })
          await appendFile(path, line, 'utf8')
        })
        .catch(() => undefined)
    }
  }

  private ingest(e: CotermEvent): void {
    switch (e.type) {
      case 'session.started':
        this.sessionDevice.set(e.sessionId, e.deviceId)
        this.push({
          kind: 'session.start',
          sessionId: e.sessionId,
          deviceId: e.deviceId,
          protocol: e.protocol,
          ...(e.host === undefined || e.host === '' ? {} : { host: e.host }),
          ...(e.port === undefined || e.port === 0 ? {} : { port: e.port }),
          ...(e.user === undefined || e.user === '' ? {} : { user: e.user }),
          t: e.t,
        })
        return
      case 'session.closed':
        this.push({ kind: 'session.end', sessionId: e.sessionId, t: e.t, reason: e.reason })
        return
      case 'command.sent':
        this.cmdSession.set(e.cmdId, e.sessionId)
        this.push({ kind: 'command', sessionId: e.sessionId, t: e.t, command: e.command, origin: e.origin, ...(e.actor === undefined ? {} : { actor: e.actor }) })
        return
      case 'command.done':
        this.push({ kind: 'command.done', sessionId: this.cmdSession.get(e.cmdId) ?? '', t: this.now(), ms: e.ms, timedOut: e.timedOut, ...(e.errorCode === undefined ? {} : { errorCode: e.errorCode }) })
        return
      case 'command.pending_approval':
      case 'command.approved':
      case 'command.rejected':
        this.push({ kind: 'approval', sessionId: e.sessionId, t: e.t, command: e.command, actor: e.actor, decision: e.type })
        return
      case 'file.list':
        this.push({ kind: 'file', sessionId: e.sessionId, t: e.t, op: 'list', path: e.dir, bytes: e.count })
        return
      case 'file.upload':
        this.push({ kind: 'file', sessionId: e.sessionId, t: e.t, op: 'upload', path: e.remotePath, bytes: e.bytes })
        return
      case 'file.download':
        this.push({ kind: 'file', sessionId: e.sessionId, t: e.t, op: 'download', path: e.remotePath, bytes: e.bytes })
        return
      case 'file.delete':
        this.push({ kind: 'file', sessionId: e.sessionId, t: e.t, op: 'delete', path: e.path })
        return
      case 'file.mkdir':
        this.push({ kind: 'file', sessionId: e.sessionId, t: e.t, op: 'mkdir', path: e.path })
        return
      case 'file.rename':
        this.push({ kind: 'file', sessionId: e.sessionId, t: e.t, op: 'rename', path: `${e.from} -> ${e.to}` })
        return
      default:
        return
    }
  }

  query(q: TrajectoryQuery = {}): TrajectoryEvent[] {
    const needle = q.q?.toLowerCase()
    const kinds = q.kinds === undefined ? undefined : new Set(q.kinds)
    let list = this.buf.filter((ev) => {
      if (kinds !== undefined && !kinds.has(ev.kind)) return false
      if (q.since !== undefined && ev.t < q.since) return false
      if (q.until !== undefined && ev.t > q.until) return false
      if (q.deviceId !== undefined && this.sessionDevice.get(ev.sessionId) !== q.deviceId) return false
      if (needle !== undefined) {
        const hay = `${ev.command ?? ''} ${ev.path ?? ''}`.toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })
    if (q.limit !== undefined && q.limit > 0 && list.length > q.limit) list = list.slice(-q.limit)
    return list
  }

  /** 轨迹 → 工程活动图谱（节点/关系/意图）。 */
  activityGraph(q: TrajectoryQuery = {}, o: ActivityOptions = {}): ActivityGraph {
    return buildActivityGraph(this.query(q), o)
  }

  /** 轨迹 → 多会话泳道。 */
  activitySwimlanes(q: TrajectoryQuery = {}, o: ActivityOptions = {}): ActivitySwimlane[] {
    return buildSwimlanes(this.query(q), o)
  }

  /** 轨迹 → 意图（Agent 意图识别可用）。 */
  activityIntents(q: TrajectoryQuery = {}, o: ActivityOptions = {}): ActivityIntent[] {
    return inferIntents(this.query(q), o)
  }

  summary(q: TrajectoryQuery = {}): TrajectorySummary {
    const list = this.query(q)
    const byKind: Record<string, number> = {}
    const commands = new Map<string, number>()
    const errors = new Map<string, number>()
    const paths = new Map<string, number>()
    const hourly = new Array<number>(24).fill(0)
    let firstAt: number | null = null
    let lastAt: number | null = null
    for (const ev of list) {
      byKind[ev.kind] = (byKind[ev.kind] ?? 0) + 1
      if (firstAt === null || ev.t < firstAt) firstAt = ev.t
      if (lastAt === null || ev.t > lastAt) lastAt = ev.t
      const hour = new Date(ev.t).getHours()
      hourly[hour] = (hourly[hour] ?? 0) + 1
      if (ev.kind === 'command' && ev.command !== undefined) bump(commands, ev.command)
      if (ev.kind === 'command.done' && ev.errorCode !== undefined) bump(errors, ev.errorCode)
      if (ev.kind === 'file' && ev.path !== undefined) bump(paths, ev.path)
    }
    return {
      total: list.length,
      byKind,
      topCommands: topEntries(commands, 10).map(([command, count]) => ({ command, count })),
      errors: topEntries(errors, 10).map(([code, count]) => ({ code, count })),
      topPaths: topEntries(paths, 10).map(([path, count]) => ({ path, count })),
      firstAt,
      lastAt,
      hourly,
    }
  }
}
