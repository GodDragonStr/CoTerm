import type { TrajectoryEvent, TrajectoryQuery } from './trajectory.js'

export type ActivitySource = 'terminal' | 'git' | 'dagu' | 'postgres'

export type ActivityNodeKind = 'session' | 'command' | 'file' | 'approval' | 'intent' | 'external'

export interface ActivityActor {
  kind: 'human' | 'ai'
  name?: string
  intent?: string
}

/** 非终端工程活动（由各数据源采集器产出，统一并入泳道/图谱/意图）。 */
export interface ExternalActivity {
  id: string
  source: Exclude<ActivitySource, 'terminal'>
  /** 同一数据源的逻辑泳道（Git 仓库 / Dagu DAG / PostgreSQL 数据库）。 */
  laneId: string
  laneLabel: string
  t: number
  endT?: number
  actor?: ActivityActor
  context: string
  operation: string
  label: string
  ref?: string
  status?: string
  durationMs?: number
  detail?: string
  metrics?: Record<string, number>
}

/** 各数据源的采集状态（UI/Agent 可见：是否可达、条数、原因）。 */
export interface ActivitySourceStatus {
  source: ActivitySource
  label: string
  ok: boolean
  count: number
  message?: string
}

export interface ActivityNode {
  id: string
  kind: ActivityNodeKind
  label: string
  t: number
  endT?: number
  actor?: ActivityActor
  deviceId?: string
  sessionId?: string
  /** 上下文：设备名/主机、路径等。 */
  context: string
  /** 操作：run / upload / download / delete / mkdir / rename / path / approve / reject / start / intent 等。 */
  operation: string
  command?: string
  path?: string
  bytes?: number
  errorCode?: string
  ms?: number
  intentId?: string
  confidence?: number
  eventSeq?: number
  evidence?: string[]
  source?: ActivitySource
  ref?: string
  status?: string
  durationMs?: number
  detail?: string
  metrics?: Record<string, number>
}

export interface ActivityEdge {
  id: string
  from: string
  to: string
  kind: 'sequence' | 'context' | 'file' | 'intent' | 'approval'
  label?: string
}

export interface ActivityIntent {
  id: string
  label: string
  category: string
  confidence: number
  tStart: number
  tEnd: number
  deviceId?: string
  sessionId?: string
  eventSeqs: number[]
  evidence: string[]
  source?: ActivitySource
  itemIds?: string[]
}

export interface ActivityGraph {
  nodes: ActivityNode[]
  edges: ActivityEdge[]
  intents: ActivityIntent[]
  timeRange: { start: number; end: number }
  sources?: ActivitySourceStatus[]
}

export interface ActivitySwimlaneItem {
  id: string
  eventSeq: number
  t: number
  kind: 'command' | 'file' | 'approval' | 'session' | 'external'
  operation: string
  label: string
  actor?: ActivityActor
  context: string
  path?: string
  intentId?: string
  bytes?: number
  errorCode?: string
  source?: ActivitySource
  ref?: string
  status?: string
  durationMs?: number
  detail?: string
}

export interface ActivitySwimlane {
  id: string
  label: string
  deviceId?: string
  sessionId: string
  start: number
  end: number
  items: ActivitySwimlaneItem[]
  intents: ActivityIntent[]
  source?: ActivitySource
}

export interface ActivityOptions {
  /** deviceId → 可读设备名。 */
  deviceNames?: Record<string, string>
  /** 非终端工程活动（Git / Dagu / PostgreSQL 等）。 */
  external?: ExternalActivity[]
  /** 数据源采集状态。 */
  sourceStatus?: ActivitySourceStatus[]
}

function actorOf(ev: TrajectoryEvent): ActivityActor | undefined {
  if (ev.actor === undefined) return undefined
  const kind = ev.actor.kind === 'ai' ? 'ai' : 'human'
  return {
    kind,
    ...(ev.actor.name === undefined ? {} : { name: ev.actor.name }),
    ...(ev.actor.intent === undefined ? {} : { intent: ev.actor.intent }),
  }
}

function deviceLabel(deviceId: string | undefined, opts: ActivityOptions): string {
  if (deviceId === undefined || deviceId === '') return '未分组'
  return opts.deviceNames?.[deviceId] ?? deviceId
}

interface IntentMatch {
  weight: number
  reason: string
}

interface IntentRule {
  category: string
  label: string
  match(ev: TrajectoryEvent): IntentMatch | undefined
}

const RE_CONFIG_DEPLOY = /(?:^|\s)(configure|conf\s+t|system-view|edit\s|set\s|commit|write\s+memory|write\s+mem|save)(?:\s|$)/i
const RE_CONFIG_BACKUP = /(?:show|display)\s+(?:running-config|current-configuration|startup-config)|backup/i
const RE_LOG_COLLECT = /(?:show|display|tail|journalctl|dmesg|cat)\s+[^|]*\b(log|logs|messages|syslog|error|err)\b/i
const RE_GREP_ERROR = /\bgrep\s+.*(error|fail|warn)/i
const RE_TROUBLESHOOT = /\b(ping|traceroute|tracert|telnet|ssh|nc|netstat|ss|ifconfig|ip\s+(?:addr|route)|show\s+ip|display\s+ip|show\s+interface|display\s+interface|arp)\b/i
const RE_SCRIPT_EXEC = /\b(bash|sh|python3?|perl|node)\s+\S+\.(sh|py|js|pl)\b/i
const RE_SHOW_CMD = /\b(show|display)\s+\w+/i
const RE_INSPECT_CMD = /^(ps|top|df|free|uptime|uname|ls|cat|systemctl\s+status|whoami|hostname)\b/i
const RE_CONFIG_FILE = /\.(cfg|conf|ini|yaml|yml|json|xml)$/i
const RE_SCRIPT_FILE = /\.(sh|py|pl|js)$/i
const RE_LOG_FILE = /\.(log|txt|tar|gz|zip)$/i

const RULES: IntentRule[] = [
  {
    category: 'config-deploy',
    label: '配置下发/变更',
    match(ev) {
      if (ev.kind === 'command' && ev.command !== undefined && RE_CONFIG_DEPLOY.test(ev.command)) {
        return { weight: 2, reason: `命令：${ev.command}` }
      }
      if (ev.kind === 'file' && ev.op === 'upload' && ev.path !== undefined && RE_CONFIG_FILE.test(ev.path)) {
        return { weight: 2, reason: `上传配置文件：${ev.path}` }
      }
      return undefined
    },
  },
  {
    category: 'config-backup',
    label: '配置备份',
    match(ev) {
      if (ev.kind === 'command' && ev.command !== undefined && RE_CONFIG_BACKUP.test(ev.command)) {
        return { weight: 2, reason: `命令：${ev.command}` }
      }
      if (ev.kind === 'file' && ev.op === 'download' && ev.path !== undefined && /\.(cfg|conf|bak)$/i.test(ev.path)) {
        return { weight: 2, reason: `下载配置：${ev.path}` }
      }
      return undefined
    },
  },
  {
    category: 'log-collect',
    label: '日志采集/分析',
    match(ev) {
      if (ev.kind === 'command' && ev.command !== undefined && (RE_LOG_COLLECT.test(ev.command) || RE_GREP_ERROR.test(ev.command))) {
        return { weight: 1, reason: `命令：${ev.command}` }
      }
      if (ev.kind === 'file' && ev.op === 'download' && ev.path !== undefined && RE_LOG_FILE.test(ev.path)) {
        return { weight: 1, reason: `下载日志/归档：${ev.path}` }
      }
      return undefined
    },
  },
  {
    category: 'troubleshoot',
    label: '连通性排障',
    match(ev) {
      if (ev.kind === 'command' && ev.command !== undefined && RE_TROUBLESHOOT.test(ev.command)) {
        return { weight: 2, reason: `命令：${ev.command}` }
      }
      return undefined
    },
  },
  {
    category: 'script',
    label: '脚本执行',
    match(ev) {
      if (ev.kind === 'command' && ev.command !== undefined && RE_SCRIPT_EXEC.test(ev.command)) {
        return { weight: 2, reason: `命令：${ev.command}` }
      }
      if (ev.kind === 'file' && ev.op === 'upload' && ev.path !== undefined && RE_SCRIPT_FILE.test(ev.path)) {
        return { weight: 1, reason: `上传脚本：${ev.path}` }
      }
      return undefined
    },
  },
  {
    category: 'file-transfer',
    label: '文件传输/整理',
    match(ev) {
      if (ev.kind === 'file' && ev.op !== undefined && ['upload', 'download', 'delete', 'mkdir', 'rename'].includes(ev.op)) {
        return { weight: 1, reason: `${ev.op}：${ev.path ?? ''}` }
      }
      return undefined
    },
  },
  {
    category: 'inspection',
    label: '设备巡检',
    match(ev) {
      if (ev.kind === 'command' && ev.command !== undefined && (RE_SHOW_CMD.test(ev.command) || RE_INSPECT_CMD.test(ev.command))) {
        return { weight: 1, reason: `命令：${ev.command}` }
      }
      return undefined
    },
  },
]

/**
 * 轨迹 → 意图（确定性规则推断，离线可用）：
 * 按会话聚合规则命中，按加权得分取最匹配的若干意图；无具体规则时退化为“终端命令操作”。
 */
export function inferIntents(events: TrajectoryEvent[], opts: ActivityOptions = {}): ActivityIntent[] {
  const sorted = [...events].sort((a, b) => a.seq - b.seq)
  const bySession = new Map<string, TrajectoryEvent[]>()
  for (const ev of sorted) {
    if (ev.sessionId === '') continue
    const list = bySession.get(ev.sessionId) ?? []
    list.push(ev)
    bySession.set(ev.sessionId, list)
  }
  const out: ActivityIntent[] = []
  for (const [sessionId, list] of bySession) {
    const commandEvents = list.filter((e) => e.kind === 'command')
    const matchedByRule: Array<{ rule: IntentRule; matches: Array<{ ev: TrajectoryEvent; reason: string; weight: number }>; score: number }> = []
    for (const rule of RULES) {
      const matches: Array<{ ev: TrajectoryEvent; reason: string; weight: number }> = []
      for (const ev of list) {
        const m = rule.match(ev)
        if (m !== undefined) matches.push({ ev, reason: m.reason, weight: m.weight })
      }
      if (matches.length === 0) continue
      const score = matches.reduce((s, m) => s + m.weight, 0)
      const minRequired = rule.category === 'inspection' ? 3 : 1
      if (matches.length >= minRequired || score >= 3) matchedByRule.push({ rule, matches, score })
    }
    matchedByRule.sort((a, b) => b.score - a.score)
    const hasSpecificFile = matchedByRule.some(
      (x) => x.rule.category === 'config-deploy' || x.rule.category === 'config-backup' || x.rule.category === 'log-collect' || x.rule.category === 'script',
    )
    const candidates = hasSpecificFile ? matchedByRule.filter((x) => x.rule.category !== 'file-transfer') : matchedByRule
    const chosen = candidates.slice(0, 3)
    for (const item of chosen) {
      const seqs = [...new Set(item.matches.map((m) => m.ev.seq))].sort((a, b) => a - b)
      const times = item.matches.map((m) => m.ev.t)
      const confidence = Math.min(0.95, 0.55 + 0.08 * item.matches.length + Math.min(0.2, item.score * 0.03))
      const first = list[0]
      out.push({
        id: `intent:${sessionId}:${item.rule.category}`,
        label: item.rule.label,
        category: item.rule.category,
        confidence: Math.round(confidence * 100) / 100,
        tStart: Math.min(...times),
        tEnd: Math.max(...times),
        ...(first?.deviceId === undefined ? {} : { deviceId: first.deviceId }),
        sessionId,
        eventSeqs: seqs,
        evidence: [...new Set(item.matches.map((m) => m.reason))].slice(0, 6),
      })
    }
    if (out.every((it) => it.sessionId !== sessionId) && commandEvents.length > 0) {
      const times = commandEvents.map((e) => e.t)
      out.push({
        id: `intent:${sessionId}:generic`,
        label: '终端命令操作',
        category: 'generic',
        confidence: 0.4,
        tStart: Math.min(...times),
        tEnd: Math.max(...times),
        ...(commandEvents[0]?.deviceId === undefined ? {} : { deviceId: commandEvents[0].deviceId }),
        sessionId,
        eventSeqs: commandEvents.map((e) => e.seq),
        evidence: commandEvents.slice(0, 3).map((e) => `命令：${e.command ?? ''}`),
      })
    }
  }
  return [...out, ...inferExternalIntents(opts.external ?? [])].sort((a, b) => a.tStart - b.tStart)
}

const EXTERNAL_INTENT_META: Record<Exclude<ActivitySource, 'terminal'>, { category: string; label: string }> = {
  git: { category: 'code-change', label: '代码提交' },
  dagu: { category: 'workflow-run', label: '工作流执行' },
  postgres: { category: 'db-activity', label: '数据库活动' },
}

/** 非终端活动 → 每数据源泳道的意图聚类（代码提交 / 工作流执行 / 数据库活动）。 */
export function inferExternalIntents(external: ExternalActivity[]): ActivityIntent[] {
  const groups = new Map<string, ExternalActivity[]>()
  for (const item of external) {
    const key = `${item.source}:${item.laneId}`
    const list = groups.get(key) ?? []
    list.push(item)
    groups.set(key, list)
  }
  const out: ActivityIntent[] = []
  for (const list of groups.values()) {
    const first = list[0]
    if (first === undefined) continue
    const meta = EXTERNAL_INTENT_META[first.source]
    const ts = list.map((x) => x.t)
    const conf = Math.min(0.92, 0.62 + 0.03 * list.length)
    out.push({
      id: `intent:${first.source}:${first.laneId}:${meta.category}`,
      label: meta.label,
      category: meta.category,
      confidence: Math.round(conf * 100) / 100,
      tStart: Math.min(...ts),
      tEnd: Math.max(...ts, ...list.map((x) => x.endT ?? x.t)),
      sessionId: first.laneId,
      eventSeqs: [],
      itemIds: list.map((x) => x.id),
      evidence: [...new Set(list.map((x) => `${x.source}: ${x.label}`))].slice(0, 6),
      source: first.source,
    })
  }
  return out
}

/** eventSeq → 主 intentId（取置信度最高者）。 */
export function primaryIntentBySeq(intents: ActivityIntent[]): Map<number, string> {
  const map = new Map<number, string>()
  const ranked = [...intents].sort((a, b) => b.confidence - a.confidence)
  for (const it of ranked) {
    for (const seq of it.eventSeqs) {
      if (!map.has(seq)) map.set(seq, it.id)
    }
  }
  return map
}

function fileOpEvent(ev: TrajectoryEvent): boolean {
  return ev.kind === 'file' && ev.op !== undefined && ev.op !== 'list'
}

/** 轨迹 → 活动图谱（节点 + 关系边 + 意图节点）。 */
export function buildActivityGraph(events: TrajectoryEvent[], opts: ActivityOptions = {}): ActivityGraph {
  const sorted = [...events].sort((a, b) => a.seq - b.seq)
  const intents = inferIntents(sorted, opts)
  const seqIntent = primaryIntentBySeq(intents)
  const nodes: ActivityNode[] = []
  const edges: ActivityEdge[] = []
  const nodeBySeq = new Map<number, ActivityNode>()
  const sessionNodeId = new Map<string, string>()
  const sessionLastAction = new Map<string, ActivityNode | undefined>()
  const sessionLastCommand = new Map<string, ActivityNode | undefined>()
  const pathNodeId = new Map<string, string>()
  const edgeSeen = new Set<string>()
  const addEdge = (from: string, to: string, kind: ActivityEdge['kind'], label?: string): void => {
    const id = `${kind}:${from}->${to}`
    if (from === to || edgeSeen.has(id)) return
    edgeSeen.add(id)
    edges.push({ id, from, to, kind, ...(label === undefined ? {} : { label }) })
  }
  const ensureSession = (sessionId: string, deviceId: string | undefined, t: number): ActivityNode => {
    const existing = sessionNodeId.get(sessionId)
    if (existing !== undefined) {
      return nodes.find((n) => n.id === existing) as ActivityNode
    }
    const id = `session:${sessionId}`
    const node: ActivityNode = {
      id,
      kind: 'session',
      label: deviceLabel(deviceId, opts),
      t,
      ...(deviceId === undefined ? {} : { deviceId }),
      sessionId,
      context: deviceLabel(deviceId, opts),
      operation: 'start',
    }
    nodes.push(node)
    sessionNodeId.set(sessionId, id)
    return node
  }
  const ensurePath = (path: string, deviceId: string | undefined, sessionId: string, t: number): string => {
    const existing = pathNodeId.get(path)
    if (existing !== undefined) return existing
    const id = `path:${path}`
    pathNodeId.set(path, id)
    nodes.push({
      id,
      kind: 'file',
      label: path.split('/').pop() ?? path,
      t,
      ...(deviceId === undefined ? {} : { deviceId }),
      sessionId,
      context: path,
      operation: 'path',
      path,
    })
    return id
  }

  for (const ev of sorted) {
    const actor = actorOf(ev)
    const intentId = seqIntent.get(ev.seq)
    if (ev.kind === 'session.start') {
      if (ev.sessionId === '') continue
      ensureSession(ev.sessionId, ev.deviceId, ev.t)
      continue
    }
    if (ev.kind === 'session.end') {
      const sid = sessionNodeId.get(ev.sessionId)
      if (sid !== undefined) {
        const s = nodes.find((n) => n.id === sid)
        if (s !== undefined) s.endT = ev.t
      }
      continue
    }
    if (ev.kind === 'command.done') {
      const cmdNode = sessionLastCommand.get(ev.sessionId)
      if (cmdNode !== undefined) {
        cmdNode.endT = ev.t
        if (ev.ms !== undefined) cmdNode.ms = ev.ms
        if (ev.errorCode !== undefined) cmdNode.errorCode = ev.errorCode
      }
      continue
    }
    if (ev.kind === 'command' && ev.command !== undefined) {
      if (ev.sessionId === '') continue
      const sess = ensureSession(ev.sessionId, ev.deviceId, ev.t)
      const node: ActivityNode = {
        id: `ev:${ev.seq}`,
        kind: 'command',
        label: ev.command,
        t: ev.t,
        ...(actor === undefined ? {} : { actor }),
        ...(ev.deviceId === undefined ? {} : { deviceId: ev.deviceId }),
        sessionId: ev.sessionId,
        context: deviceLabel(ev.deviceId, opts),
        operation: 'run',
        command: ev.command,
        ...(intentId === undefined ? {} : { intentId }),
        eventSeq: ev.seq,
      }
      nodes.push(node)
      nodeBySeq.set(ev.seq, node)
      addEdge(sess.id, node.id, 'context')
      const prev = sessionLastAction.get(ev.sessionId)
      if (prev !== undefined) addEdge(prev.id, node.id, 'sequence')
      sessionLastAction.set(ev.sessionId, node)
      sessionLastCommand.set(ev.sessionId, node)
      continue
    }
    if (fileOpEvent(ev) && ev.path !== undefined) {
      if (ev.sessionId === '') continue
      const sess = ensureSession(ev.sessionId, ev.deviceId, ev.t)
      const op = ev.op ?? 'file'
      const node: ActivityNode = {
        id: `ev:${ev.seq}`,
        kind: 'file',
        label: `${op} ${ev.path.split('/').pop() ?? ev.path}`,
        t: ev.t,
        ...(actor === undefined ? {} : { actor }),
        ...(ev.deviceId === undefined ? {} : { deviceId: ev.deviceId }),
        sessionId: ev.sessionId,
        context: ev.path,
        operation: op,
        path: ev.path,
        ...(ev.bytes === undefined ? {} : { bytes: ev.bytes }),
        ...(intentId === undefined ? {} : { intentId }),
        eventSeq: ev.seq,
      }
      nodes.push(node)
      nodeBySeq.set(ev.seq, node)
      addEdge(sess.id, node.id, 'context')
      const prev = sessionLastAction.get(ev.sessionId)
      if (prev !== undefined) addEdge(prev.id, node.id, 'sequence')
      const pNode = ensurePath(ev.path, ev.deviceId, ev.sessionId, ev.t)
      addEdge(node.id, pNode, 'file', op)
      sessionLastAction.set(ev.sessionId, node)
      continue
    }
    if (ev.kind === 'approval') {
      if (ev.sessionId === '') continue
      const sess = ensureSession(ev.sessionId, ev.deviceId, ev.t)
      const decision = (ev.decision ?? '').replace('command.', '') || 'approval'
      const node: ActivityNode = {
        id: `ev:${ev.seq}`,
        kind: 'approval',
        label: `${decision} ${ev.command ?? ''}`.trim(),
        t: ev.t,
        ...(actor === undefined ? {} : { actor }),
        ...(ev.deviceId === undefined ? {} : { deviceId: ev.deviceId }),
        sessionId: ev.sessionId,
        context: deviceLabel(ev.deviceId, opts),
        operation: decision,
        ...(ev.command === undefined ? {} : { command: ev.command }),
        ...(intentId === undefined ? {} : { intentId }),
        eventSeq: ev.seq,
      }
      nodes.push(node)
      nodeBySeq.set(ev.seq, node)
      addEdge(sess.id, node.id, 'context')
      const prev = sessionLastAction.get(ev.sessionId)
      if (prev !== undefined) addEdge(prev.id, node.id, 'sequence')
      const cmdNode = sessionLastCommand.get(ev.sessionId)
      if (cmdNode !== undefined && ev.command !== undefined && cmdNode.command === ev.command) {
        addEdge(node.id, cmdNode.id, 'approval', decision)
      }
      sessionLastAction.set(ev.sessionId, node)
      continue
    }
  }

  const externalByItemId = new Map<string, string>()
  const externalLaneNode = new Map<string, ActivityNode>()
  const externalLastAction = new Map<string, ActivityNode | undefined>()
  const sortedExternal = [...(opts.external ?? [])].sort((a, b) => a.t - b.t)
  for (const item of sortedExternal) {
    let lane = externalLaneNode.get(item.laneId)
    if (lane === undefined) {
      lane = {
        id: `lane:${item.laneId}`,
        kind: 'session',
        label: item.laneLabel,
        t: item.t,
        sessionId: item.laneId,
        context: item.context,
        operation: 'start',
        source: item.source,
      }
      nodes.push(lane)
      externalLaneNode.set(item.laneId, lane)
    } else if (item.t < lane.t) {
      lane.t = item.t
    }
    const nodeId = `ext:${item.id}`
    const node: ActivityNode = {
      id: nodeId,
      kind: 'external',
      label: item.label,
      t: item.t,
      ...(item.endT === undefined ? {} : { endT: item.endT }),
      ...(item.actor === undefined ? {} : { actor: item.actor }),
      sessionId: item.laneId,
      context: item.context,
      operation: item.operation,
      source: item.source,
      ...(item.ref === undefined ? {} : { ref: item.ref }),
      ...(item.status === undefined ? {} : { status: item.status }),
      ...(item.durationMs === undefined ? {} : { durationMs: item.durationMs }),
      ...(item.detail === undefined ? {} : { detail: item.detail }),
      ...(item.metrics === undefined ? {} : { metrics: item.metrics }),
    }
    nodes.push(node)
    externalByItemId.set(item.id, nodeId)
    addEdge(lane.id, node.id, 'context', item.source)
    const prev = externalLastAction.get(item.laneId)
    if (prev !== undefined) addEdge(prev.id, node.id, 'sequence')
    externalLastAction.set(item.laneId, node)
  }

  for (const intent of intents) {
    const node: ActivityNode = {
      id: intent.id,
      kind: 'intent',
      label: `${intent.label} ${Math.round(intent.confidence * 100)}%`,
      t: intent.tStart,
      endT: intent.tEnd,
      ...(intent.deviceId === undefined ? {} : { deviceId: intent.deviceId }),
      sessionId: intent.sessionId,
      context: `${intent.source !== undefined ? intent.source : deviceLabel(intent.deviceId, opts)} · ${(intent.sessionId ?? '').slice(0, 18)}`,
      operation: 'intent',
      intentId: intent.id,
      confidence: intent.confidence,
      evidence: intent.evidence,
      ...(intent.source === undefined ? {} : { source: intent.source }),
    }
    nodes.push(node)
    for (const seq of intent.eventSeqs) {
      const target = nodeBySeq.get(seq)
      if (target !== undefined) addEdge(node.id, target.id, 'intent', intent.category)
    }
    for (const itemId of intent.itemIds ?? []) {
      const targetId = externalByItemId.get(itemId)
      if (targetId !== undefined) addEdge(node.id, targetId, 'intent', intent.category)
    }
  }

  const times = [...sorted.map((e) => e.t), ...sortedExternal.flatMap((x) => [x.t, x.endT ?? x.t])]
  return {
    nodes,
    edges,
    intents,
    timeRange: { start: times.length > 0 ? Math.min(...times) : 0, end: times.length > 0 ? Math.max(...times) : 0 },
    ...(opts.sourceStatus === undefined ? {} : { sources: opts.sourceStatus }),
  }
}

/** 轨迹 → 多会话泳道（每个会话一条泳道，按时间排列活动项）。 */
export function buildSwimlanes(events: TrajectoryEvent[], opts: ActivityOptions = {}): ActivitySwimlane[] {
  const sorted = [...events].sort((a, b) => a.seq - b.seq)
  const intents = inferIntents(sorted, opts)
  const seqIntent = primaryIntentBySeq(intents)
  const bySession = new Map<string, { deviceId?: string; items: ActivitySwimlaneItem[]; start: number; end: number; intents: ActivityIntent[] }>()
  for (const ev of sorted) {
    if (ev.sessionId === '') continue
    const rec = bySession.get(ev.sessionId) ?? { items: [], start: ev.t, end: ev.t, intents: [] }
    rec.start = Math.min(rec.start, ev.t)
    rec.end = Math.max(rec.end, ev.t)
    if (ev.deviceId !== undefined && rec.deviceId === undefined) rec.deviceId = ev.deviceId
    const actor = actorOf(ev)
    if (ev.kind === 'command' && ev.command !== undefined) {
      rec.items.push({
        id: `ev:${ev.seq}`,
        eventSeq: ev.seq,
        t: ev.t,
        kind: 'command',
        operation: 'run',
        label: ev.command,
        ...(actor === undefined ? {} : { actor }),
        context: deviceLabel(ev.deviceId, opts),
        ...(seqIntent.get(ev.seq) === undefined ? {} : { intentId: seqIntent.get(ev.seq) }),
      })
    } else if (fileOpEvent(ev) && ev.path !== undefined) {
      rec.items.push({
        id: `ev:${ev.seq}`,
        eventSeq: ev.seq,
        t: ev.t,
        kind: 'file',
        operation: ev.op ?? 'file',
        label: `${ev.op ?? 'file'} ${ev.path}`,
        ...(actor === undefined ? {} : { actor }),
        context: ev.path,
        path: ev.path,
        ...(ev.bytes === undefined ? {} : { bytes: ev.bytes }),
        ...(seqIntent.get(ev.seq) === undefined ? {} : { intentId: seqIntent.get(ev.seq) }),
      })
    } else if (ev.kind === 'approval') {
      const decision = (ev.decision ?? '').replace('command.', '') || 'approval'
      rec.items.push({
        id: `ev:${ev.seq}`,
        eventSeq: ev.seq,
        t: ev.t,
        kind: 'approval',
        operation: decision,
        label: `${decision} ${ev.command ?? ''}`.trim(),
        ...(actor === undefined ? {} : { actor }),
        context: deviceLabel(ev.deviceId, opts),
        ...(seqIntent.get(ev.seq) === undefined ? {} : { intentId: seqIntent.get(ev.seq) }),
      })
    } else if (ev.kind === 'command.done' && ev.errorCode !== undefined) {
      const last = rec.items[rec.items.length - 1]
      if (last !== undefined && last.kind === 'command') {
        last.errorCode = ev.errorCode
      }
    }
    bySession.set(ev.sessionId, rec)
  }
  const out: ActivitySwimlane[] = []
  for (const [sessionId, rec] of bySession) {
    const laneIntents = intents.filter((it) => it.sessionId === sessionId && it.source === undefined)
    rec.intents = laneIntents
    out.push({
      id: `lane:${sessionId}`,
      label: `${deviceLabel(rec.deviceId, opts)} · ${sessionId.slice(0, 8)}`,
      ...(rec.deviceId === undefined ? {} : { deviceId: rec.deviceId }),
      sessionId,
      source: 'terminal',
      start: rec.start,
      end: rec.end,
      items: rec.items,
      intents: laneIntents,
    })
  }
  const extGroups = new Map<string, { source: ExternalActivity['source']; label: string; items: ExternalActivity[] }>()
  for (const item of [...(opts.external ?? [])].sort((a, b) => a.t - b.t)) {
    const rec = extGroups.get(item.laneId) ?? { source: item.source, label: item.laneLabel, items: [] }
    rec.items.push(item)
    extGroups.set(item.laneId, rec)
  }
  for (const [laneId, rec] of extGroups) {
    const laneIntents = intents.filter((it) => it.source === rec.source && it.sessionId === laneId)
    const start = Math.min(...rec.items.map((x) => x.t))
    const end = Math.max(...rec.items.map((x) => x.endT ?? x.t))
    out.push({
      id: `lane:${laneId}`,
      label: rec.label,
      sessionId: laneId,
      source: rec.source,
      start,
      end,
      items: rec.items.map((item) => ({
        id: `ext:${item.id}`,
        eventSeq: 0,
        t: item.t,
        kind: 'external',
        operation: item.operation,
        label: item.label,
        ...(item.actor === undefined ? {} : { actor: item.actor }),
        context: item.context,
        source: item.source,
        ...(item.ref === undefined ? {} : { ref: item.ref }),
        ...(item.status === undefined ? {} : { status: item.status }),
        ...(item.durationMs === undefined ? {} : { durationMs: item.durationMs }),
        ...(item.detail === undefined ? {} : { detail: item.detail }),
      })),
      intents: laneIntents,
    })
  }
  return out.sort((a, b) => a.start - b.start)
}

/** 统一查询入口（给 IPC/MCP 复用）。 */
export function buildActivity(
  events: TrajectoryEvent[],
  query: { view: 'graph' } | { view: 'swimlanes' } | { view: 'intents' },
  opts: ActivityOptions = {},
): ActivityGraph | ActivitySwimlane[] | ActivityIntent[] {
  if (query.view === 'intents') return inferIntents(events, opts)
  if (query.view === 'swimlanes') return buildSwimlanes(events, opts)
  return buildActivityGraph(events, opts)
}

export type { TrajectoryQuery }
