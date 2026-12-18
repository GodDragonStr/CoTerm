import { useEffect, useMemo, useState } from 'react'
import type { ActivityGraph, ActivityIntent, ActivityNode, ActivitySource, ActivitySwimlane } from '../../../app-main/src/activity.js'
import { T } from '../ui/theme.js'

export interface ActivityViewProps {
  sessions: Array<{ id: string; name: string }>
  /** 打开某会话的只读回放。 */
  onOpenReplay: (sessionId: string) => void
  /** 嵌入轨迹面板时使用紧凑布局（隐藏重复标题，详情改为底部抽屉）。 */
  embedded?: boolean
}

type View = 'swimlanes' | 'graph'
type Range = '15m' | '1h' | 'all'

const KIND_LABEL: Record<string, string> = { session: '会话/泳道', command: '命令', file: '文件', approval: '审批', intent: '意图', external: '外部活动' }
const SOURCE_LABEL: Record<ActivitySource, string> = { terminal: '终端', git: 'Git', dagu: 'Dagu', postgres: 'PostgreSQL' }
const SOURCE_COLOR: Record<ActivitySource, string> = {
  terminal: '#5b9cf0',
  git: '#d19a66',
  dagu: '#c678dd',
  postgres: '#56b6c2',
}
const OP_LABEL: Record<string, string> = {
  start: '开始',
  run: '执行',
  path: '文件路径',
  upload: '上传',
  download: '下载',
  delete: '删除',
  mkdir: '新建目录',
  rename: '重命名',
  list: '列目录',
  approved: '批准',
  rejected: '拒绝',
  pending_approval: '待审批',
  intent: '意图识别',
  commit: '代码提交',
  activity: '数据库活动',
}
  const FILE_COLOR: Record<string, string> = {
  upload: '#4fa8a0',
  download: '#6aa9c7',
  delete: '#d9777f',
  mkdir: '#cfa45a',
  rename: '#93a1c7',
}

function opLabel(op: string): string {
  return OP_LABEL[op] ?? op
}
function actorLabel(actor: { kind: 'human' | 'ai'; name?: string } | undefined): string {
  if (actor === undefined) return '—'
  return actor.kind === 'ai' ? `AI${actor.name === undefined ? '' : `:${actor.name}`}` : '我（人工）'
}
function timeLabel(t: number): string {
  if (!Number.isFinite(t) || t <= 0) return '—'
  return new Date(t).toLocaleString('zh-CN', { hour12: false })
}
function nodeColor(n: ActivityNode): string {
  if (n.source !== undefined && n.source !== 'terminal') return SOURCE_COLOR[n.source]
  if (n.kind === 'intent') return '#93a1c7'
  if (n.kind === 'session') return '#7b8794'
  if (n.kind === 'approval') return n.operation === 'rejected' ? '#d9777f' : '#cfa45a'
  if (n.kind === 'file') return FILE_COLOR[n.operation] ?? '#8a9ba8'
  if (n.kind === 'external') return SOURCE_COLOR[n.source ?? 'git']
  return '#5b9cf0'
}
function intentOf(graph: ActivityGraph | undefined, id: string | undefined): ActivityIntent | undefined {
  if (id === undefined) return undefined
  return graph?.intents.find((i) => i.id === id)
}

export function ActivityView({ sessions, onOpenReplay, embedded = false }: ActivityViewProps): JSX.Element {
  const [view, setView] = useState<View>('swimlanes')
  const [deviceId, setDeviceId] = useState('')
  const [range, setRange] = useState<Range>('all')
  const [actor, setActor] = useState<'all' | 'human' | 'ai'>('all')
  const [sourceFilter, setSourceFilter] = useState<'all' | ActivitySource>('all')
  const [kindFilter, setKindFilter] = useState<'all' | 'command' | 'file' | 'approval' | 'external'>('all')
  const [lanes, setLanes] = useState<ActivitySwimlane[]>([])
  const [graph, setGraph] = useState<ActivityGraph | undefined>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const [selectedId, setSelectedId] = useState<string | undefined>()
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let alive = true
    const since = range === '15m' ? Date.now() - 15 * 60_000 : range === '1h' ? Date.now() - 60 * 60_000 : undefined
    const q = {
      ...(deviceId === '' ? {} : { deviceId }),
      ...(since === undefined ? {} : { since }),
      limit: 800,
    }
    setLoading(true)
    setError(undefined)
    void Promise.all([
      Promise.resolve(window.coterm?.activitySwimlanes?.(q)),
      Promise.resolve(window.coterm?.activityGraph?.(q)),
    ])
      .then(([ls, g]) => {
        if (!alive) return
        setLanes((ls ?? []) as ActivitySwimlane[])
        setGraph(g as ActivityGraph | undefined)
      })
      .catch((err: unknown) => {
        if (!alive) return
        setError((err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+':\s*/, ''))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [deviceId, range, tick])

  const selected = graph?.nodes.find((n) => n.id === selectedId)
  const filteredLanes = useMemo(() => {
    return lanes
      .filter((l) => sourceFilter === 'all' || (l.source ?? 'terminal') === sourceFilter)
      .map((l) => ({
        ...l,
        items: l.items.filter((it) => (kindFilter === 'all' || it.kind === kindFilter) && (actor === 'all' || (it.actor?.kind ?? 'human') === actor)),
      }))
      .filter((l) => l.items.length > 0)
  }, [lanes, actor, kindFilter, sourceFilter])
  const filteredGraph = useMemo(() => {
    if (graph === undefined) return undefined
    if (actor === 'all' && kindFilter === 'all' && sourceFilter === 'all') return graph
    const keep = (n: ActivityNode): boolean => {
      if (sourceFilter !== 'all' && (n.source ?? 'terminal') !== sourceFilter) return false
      if (n.kind === 'session' || n.kind === 'intent') return true
      if (n.operation === 'path') return kindFilter === 'all' || kindFilter === 'file'
      if (kindFilter !== 'all' && n.kind !== kindFilter) return false
      if (actor !== 'all' && (n.actor?.kind ?? 'human') !== actor) return false
      return true
    }
    const nodes = graph.nodes.filter(keep)
    const ids = new Set(nodes.map((n) => n.id))
    return { ...graph, nodes, edges: graph.edges.filter((e) => ids.has(e.from) && ids.has(e.to)) }
  }, [graph, actor, kindFilter, sourceFilter])
  const nowRange = useMemo(() => {
    const times = graph?.nodes.flatMap((n) => [n.t, n.endT ?? n.t]) ?? []
    const start = graph !== undefined && graph.timeRange.start > 0 ? graph.timeRange.start : times.length > 0 ? Math.min(...times) : Date.now() - 3_600_000
    const end = graph !== undefined && graph.timeRange.end > 0 ? graph.timeRange.end : times.length > 0 ? Math.max(...times) : Date.now()
    return { start, end: end > start ? end : start + 1 }
  }, [graph])

  const onPick = (id: string): void => setSelectedId(id)
  const totalItems = useMemo(() => lanes.reduce((n, l) => n + l.items.length, 0), [lanes])
  const fileCount = useMemo(() => lanes.reduce((n, l) => n + l.items.filter((it) => it.kind === 'file').length, 0), [lanes])

  return (
    <div
      data-testid="activity-view"
      data-embedded={embedded ? '1' : ''}
      style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', background: embedded ? T.color.panel : T.color.bg }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: embedded ? 6 : T.space.md, padding: embedded ? '6px 8px' : '10px 16px', borderBottom: `1px solid ${T.color.border}`, background: embedded ? T.color.bg : T.color.panel, flexWrap: 'wrap' }}>
        {!embedded && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          <strong style={{ fontSize: 14, letterSpacing: 0.2 }}>工程活动图谱</strong>
          <span style={{ fontSize: 11, color: T.color.textFaint }}>多源时间线（终端 / Git / Dagu / PostgreSQL）· 命令与文件关系 · 意图聚类</span>
        </div>
        )}
        <div data-testid="activity-view-switch" style={{ display: 'inline-flex', padding: 2, background: T.color.bg, border: `1px solid ${T.color.border}`, borderRadius: 8 }}>
          <button type="button" data-testid="activity-view-swimlanes" style={segBtn(view === 'swimlanes')} onClick={() => setView('swimlanes')}>
            泳道
          </button>
          <button type="button" data-testid="activity-view-graph" style={segBtn(view === 'graph')} onClick={() => setView('graph')}>
            图谱
          </button>
        </div>
        <div style={{ marginLeft: embedded ? 0 : 'auto', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <select data-testid="activity-device" value={deviceId} onChange={(e) => setDeviceId(e.target.value)} style={controlStyle}>
            <option value="">全部设备</option>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name !== '' ? s.name : s.id}
              </option>
            ))}
          </select>
          <select data-testid="activity-range" value={range} onChange={(e) => setRange(e.target.value as Range)} style={controlStyle}>
            <option value="15m">最近 15 分钟</option>
            <option value="1h">最近 1 小时</option>
            <option value="all">全部</option>
          </select>
          <select data-testid="activity-actor" value={actor} onChange={(e) => setActor(e.target.value as 'all' | 'human' | 'ai')} style={controlStyle}>
            <option value="all">全部操作者</option>
            <option value="human">人工</option>
            <option value="ai">AI</option>
          </select>
          <select data-testid="activity-source" value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value as 'all' | ActivitySource)} style={controlStyle}>
            <option value="all">全部来源</option>
            <option value="terminal">终端会话</option>
            <option value="git">Git</option>
            <option value="dagu">Dagu</option>
            <option value="postgres">PostgreSQL</option>
          </select>
          <select data-testid="activity-kind" value={kindFilter} onChange={(e) => setKindFilter(e.target.value as 'all' | 'command' | 'file' | 'approval' | 'external')} style={controlStyle}>
            <option value="all">全部类型</option>
            <option value="command">命令</option>
            <option value="file">文件</option>
            <option value="approval">审批</option>
            <option value="external">外部活动</option>
          </select>
          <button type="button" data-testid="activity-refresh" style={{ ...controlStyle, cursor: 'pointer' }} onClick={() => setTick((v) => v + 1)}>
            {loading ? '加载中…' : '刷新'}
          </button>
        </div>
      </div>
      <div
        data-testid="activity-stats"
        style={{ display: 'flex', alignItems: 'center', gap: T.space.lg, padding: '7px 16px', borderBottom: `1px solid ${T.color.border}`, background: T.color.bg, fontSize: T.font.size.xs, color: T.color.textDim, flexWrap: 'wrap' }}
      >
        <Stat label="泳道" value={lanes.length} color="#5b9cf0" />
        <Stat label="活动" value={totalItems} color="#4fa8a0" />
        <Stat label="文件" value={fileCount} color="#6aa9c7" />
        <Stat label="意图" value={graph?.intents.length ?? 0} color="#93a1c7" />
        {(graph?.sources ?? []).length > 0 && (
          <span data-testid="activity-sources" style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
            {graph?.sources?.map((s) => (
              <span
                key={s.source}
                title={s.message ?? (s.ok ? `${s.count} 条活动` : '不可用')}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: s.ok ? T.color.textDim : '#d9777f', fontSize: T.font.size.xs }}
              >
                <span style={{ width: 6, height: 6, borderRadius: 3, background: SOURCE_COLOR[s.source], opacity: s.ok ? 0.9 : 0.35 }} />
                {s.label} {s.ok ? s.count : '不可用'}
              </span>
            ))}
          </span>
        )}
        <span data-testid="activity-legend" style={{ marginLeft: 'auto', display: 'flex', gap: 12, alignItems: 'center', color: T.color.textFaint }}>
          <LegendDot color="#5b9cf0" label="命令" />
          <LegendDot color="#4fa8a0" label="上传" />
          <LegendDot color="#6aa9c7" label="下载" />
          <LegendDot color="#d9777f" label="删除" />
          <LegendDot color="#cfa45a" label="审批" />
          <LegendDot color="#d19a66" label="Git" />
          <LegendDot color="#c678dd" label="Dagu" />
          <LegendDot color="#56b6c2" label="PostgreSQL" />
        </span>
      </div>
      {error !== undefined && <div style={{ color: T.color.danger, padding: `4px ${T.space.md}px`, fontSize: T.font.size.sm }}>{error}</div>}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: embedded ? 'column' : 'row' }}>
        <div style={{ flex: 1, minWidth: 0, minHeight: 0, overflow: 'auto', padding: embedded ? T.space.xs : T.space.sm }}>
          {filteredLanes.length === 0 ? (
            <div data-testid="activity-empty" style={{ padding: embedded ? T.space.lg : T.space.xl, color: T.color.textFaint, fontSize: T.font.size.sm }}>
              暂无活动数据。连接设备执行命令/传文件，或配置 Git / Dagu / PostgreSQL 数据源后，这里会出现多源泳道与活动图谱。
            </div>
          ) : view === 'swimlanes' ? (
            <Swimlanes lanes={filteredLanes} start={nowRange.start} end={nowRange.end} selectedId={selectedId} onPick={onPick} />
          ) : (
            <GraphView graph={filteredGraph} start={nowRange.start} end={nowRange.end} selectedId={selectedId} onPick={onPick} />
          )}
        </div>
        <aside
          data-testid="activity-detail"
          style={
            embedded
              ? { flex: '0 0 auto', maxHeight: 170, borderTop: `1px solid ${T.color.border}`, background: T.color.panel, overflow: 'auto', padding: T.space.sm, fontSize: T.font.size.xs }
              : { width: 300, flex: '0 0 300px', borderLeft: `1px solid ${T.color.border}`, background: T.color.panel, overflow: 'auto', padding: T.space.md, fontSize: T.font.size.sm }
          }
        >
          {selected !== undefined ? (
            <NodeDetail node={selected} graph={graph} onOpenReplay={onOpenReplay} />
          ) : (
            <IntentList intents={graph?.intents ?? []} onPick={onPick} />
          )}
        </aside>
      </div>
    </div>
  )
}

const controlStyle: React.CSSProperties = {
  background: T.color.bg,
  color: T.color.textDim,
  border: `1px solid ${T.color.border}`,
  borderRadius: 6,
  padding: '4px 8px',
  fontSize: T.font.size.xs,
  height: 28,
  cursor: 'pointer',
}

const segBtn = (active: boolean): React.CSSProperties => ({
  padding: '4px 16px',
  border: 'none',
  borderRadius: 6,
  background: active ? T.color.panelAlt : 'transparent',
  color: active ? T.color.text : T.color.textDim,
  fontWeight: active ? 600 : 400,
  fontSize: T.font.size.xs,
  cursor: 'pointer',
  transition: 'background 120ms ease, color 120ms ease',
})

function Stat({ label, value, color }: { label: string; value: number; color: string }): JSX.Element {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <span style={{ width: 6, height: 6, borderRadius: 3, background: color, display: 'inline-block', opacity: 0.85 }} />
      <span style={{ color: T.color.textFaint }}>{label}</span>
      <strong style={{ color: T.color.text, fontSize: T.font.size.sm, fontVariantNumeric: 'tabular-nums' }}>{value}</strong>
    </span>
  )
}

function LegendDot({ color, label }: { color: string; label: string }): JSX.Element {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
      <span style={{ width: 8, height: 8, borderRadius: 2, background: color, display: 'inline-block' }} />
      {label}
    </span>
  )
}

function Swimlanes({ lanes, start, end, selectedId, onPick }: { lanes: ActivitySwimlane[]; start: number; end: number; selectedId?: string; onPick: (id: string) => void }): JSX.Element {
  const labelW = 210
  const padR = 28
  const rowH = 64
  const top = 46
  const width = 1200
  const span = Math.max(1, end - start)
  const xOf = (t: number): number => labelW + ((Math.min(end, Math.max(start, t)) - start) / span) * (width - labelW - padR)
  const ticks = Array.from({ length: 6 }, (_, i) => start + (span * i) / 5)
  const showDate = span > 24 * 3600 * 1000
  const fmtTick = (t: number): string => {
    const d = new Date(t)
    if (showDate) {
      return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${d.toLocaleTimeString('zh-CN', { hour12: false })}`
    }
    return d.toLocaleTimeString('zh-CN', { hour12: false })
  }
  const height = top + lanes.length * rowH + 18
  return (
    <svg data-testid="swimlanes" width={width} height={height} style={{ display: 'block' }}>
      {ticks.map((t, i) => (
        <g key={i}>
          <line x1={xOf(t)} y1={top} x2={xOf(t)} y2={height - 10} stroke="rgba(255,255,255,0.05)" />
          <text x={xOf(t)} y={top - 14} fill={T.color.textFaint} fontSize={10} fontFamily={T.font.mono} textAnchor={i === 0 ? 'start' : i === 5 ? 'end' : 'middle'}>
            {fmtTick(t)}
          </text>
        </g>
      ))}
      <line x1={0} y1={top - 0.5} x2={width} y2={top - 0.5} stroke={T.color.border} />
      <line x1={labelW - 0.5} y1={top} x2={labelW - 0.5} y2={height - 10} stroke={T.color.border} />
      {lanes.map((lane, li) => {
        const rowTop = top + li * rowH
        const y = rowTop + rowH / 2 + 4
        return (
          <g key={lane.id} data-testid="swimlane" data-session={lane.sessionId}>
            <rect x={0} y={rowTop} width={width} height={rowH} fill={li % 2 === 0 ? 'rgba(255,255,255,0.018)' : 'transparent'} />
            <line x1={0} y1={rowTop + rowH - 0.5} x2={width} y2={rowTop + rowH - 0.5} stroke="rgba(255,255,255,0.05)" />
            <text x={12} y={rowTop + 24} fill={T.color.text} fontSize={12} fontWeight={500}>
              {lane.label.length > 26 ? `${lane.label.slice(0, 26)}…` : lane.label}
            </text>
            <text x={12} y={rowTop + 42} fill={T.color.textFaint} fontSize={10}>
              {lane.items.length} 活动 · {lane.intents.length} 意图
            </text>
            {lane.intents.map((it) => {
              const x1 = xOf(it.tStart)
              const x2 = xOf(it.tEnd)
              return (
                <g key={it.id}>
                  <rect x={x1} y={rowTop + 6} width={Math.max(6, x2 - x1)} height={14} rx={4} fill="rgba(147,161,199,0.12)" stroke="rgba(147,161,199,0.35)" onClick={() => onPick(it.id)} style={{ cursor: 'pointer' }} />
                  <text x={x1 + 4} y={rowTop + 16} fill="#aab5cf" fontSize={9}>
                    {it.label.length > 14 ? `${it.label.slice(0, 14)}…` : it.label}
                  </text>
                </g>
              )
            })}
            <line x1={labelW} y1={y} x2={width - padR} y2={y} stroke="rgba(255,255,255,0.10)" />
            {lane.items.map((it) => {
              const x = xOf(it.t)
              const selected = selectedId === it.id
              const ai = it.actor?.kind === 'ai'
              const stroke = selected ? '#ffffff' : ai ? '#93a1c7' : 'rgba(9,12,16,0.65)'
              const sw = selected ? 2 : ai ? 1.5 : 1
              return (
                <g key={it.id} data-testid="swimlane-item" onClick={() => onPick(it.id)} style={{ cursor: 'pointer' }}>
                  <title>{`${timeLabel(it.t)} · ${actorLabel(it.actor)} · ${opLabel(it.operation)} · ${it.label}`}</title>
                  {selected && <circle cx={x} cy={y} r={11} fill="none" stroke={T.color.accent} strokeWidth={1.2} opacity={0.8} />}
                  {it.kind === 'command' && <circle cx={x} cy={y} r={5.5} fill="#5b9cf0" stroke={stroke} strokeWidth={sw} />}
                  {it.kind === 'file' && <rect x={x - 5} y={y - 5} width={10} height={10} rx={2} fill={FILE_COLOR[it.operation] ?? '#8a9ba8'} stroke={stroke} strokeWidth={sw} />}
                  {it.kind === 'approval' && <polygon points={`${x},${y - 6.5} ${x + 6.5},${y} ${x},${y + 6.5} ${x - 6.5},${y}`} fill={it.operation === 'rejected' ? '#d9777f' : '#cfa45a'} stroke={stroke} strokeWidth={sw} />}
                  {it.kind === 'external' && (
                    <polygon
                      points={`${x},${y - 6.5} ${x + 6.5},${y} ${x},${y + 6.5} ${x - 6.5},${y}`}
                      fill={SOURCE_COLOR[it.source ?? 'git']}
                      stroke={stroke}
                      strokeWidth={sw}
                    />
                  )}
                  {it.errorCode !== undefined && <text x={x + 8} y={y - 7} fill="#d9777f" fontSize={9}>!</text>}
                </g>
              )
            })}
          </g>
        )
      })}
    </svg>
  )
}

function GraphView({ graph, start, end, selectedId, onPick }: { graph: ActivityGraph | undefined; start: number; end: number; selectedId?: string; onPick: (id: string) => void }): JSX.Element {
  const width = 1200
  const labelW = 44
  const span = Math.max(1, end - start)
  if (graph === undefined) return <div style={{ color: T.color.textFaint, fontSize: T.font.size.sm }}>图谱加载中…</div>
  const TOP = 30
  const INTENT_Y = 56
  const SESSION_Y0 = 122
  const ROW = 76
  const sessionIds = [...new Set(graph.nodes.filter((n) => n.kind !== 'intent' && n.sessionId !== undefined).map((n) => n.sessionId as string))]
  const laneY = new Map<string, number>()
  sessionIds.forEach((sid, i) => laneY.set(sid, SESSION_Y0 + i * ROW))
  const pathNodes = graph.nodes.filter((n) => n.operation === 'path')
  const intentNodes = graph.nodes.filter((n) => n.kind === 'intent')
  const fileBandY = SESSION_Y0 + sessionIds.length * ROW + 18
  const height = Math.max(280, fileBandY + 72)
  const xOf = (t: number): number => labelW + ((Math.min(end, Math.max(start, t)) - start) / span) * (width - labelW - 24)
  const ticks = Array.from({ length: 6 }, (_, i) => start + (span * i) / 5)
  const showDate = span > 24 * 3600 * 1000
  const fmtTick = (t: number): string => {
    const d = new Date(t)
    return showDate
      ? `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${d.toLocaleTimeString('zh-CN', { hour12: false })}`
      : d.toLocaleTimeString('zh-CN', { hour12: false })
  }
  const pos = new Map<string, { x: number; y: number }>()
  for (const n of graph.nodes) {
    if (n.kind === 'intent') {
      const idx = intentNodes.indexOf(n)
      pos.set(n.id, { x: xOf(n.t), y: INTENT_Y + (idx % 2) * 16 })
    } else if (n.operation === 'path') {
      const idx = pathNodes.indexOf(n)
      pos.set(n.id, { x: xOf(n.t), y: fileBandY + 30 + (idx % 3) * 14 })
    } else if (n.kind === 'session') {
      pos.set(n.id, { x: xOf(n.t) - 10, y: laneY.get(n.sessionId ?? '') ?? SESSION_Y0 })
    } else {
      const base = laneY.get(n.sessionId ?? '') ?? SESSION_Y0
      const off = n.kind === 'command' ? -12 : n.kind === 'file' ? 12 : n.kind === 'external' ? -14 : 0
      pos.set(n.id, { x: xOf(n.t), y: base + off })
    }
  }
  const edgeColor: Record<string, string> = {
    context: 'rgba(255,255,255,0.045)',
    sequence: 'rgba(125,156,198,0.38)',
    file: 'rgba(79,168,160,0.42)',
    intent: 'rgba(147,161,199,0.35)',
    approval: 'rgba(207,164,90,0.55)',
  }
  return (
    <svg data-testid="activity-graph" width={width} height={height} style={{ display: 'block' }}>
      {ticks.map((t, i) => (
        <g key={i}>
          <line x1={xOf(t)} y1={TOP} x2={xOf(t)} y2={height - 12} stroke="rgba(255,255,255,0.045)" />
          <text x={xOf(t)} y={TOP - 12} fill={T.color.textFaint} fontSize={10} fontFamily={T.font.mono} textAnchor={i === 0 ? 'start' : i === 5 ? 'end' : 'middle'}>
            {fmtTick(t)}
          </text>
        </g>
      ))}
      <line x1={0} y1={TOP - 0.5} x2={width} y2={TOP - 0.5} stroke={T.color.border} />
      <line x1={labelW - 0.5} y1={TOP} x2={labelW - 0.5} y2={height - 12} stroke={T.color.border} />
      <rect x={labelW} y={38} width={width - labelW} height={64} fill="rgba(147,161,199,0.035)" />
      <text x={10} y={INTENT_Y + 8} fill={T.color.textFaint} fontSize={10}>
        意图
      </text>
      {sessionIds.map((sid, i) => (
        <g key={sid}>
          <line x1={labelW} y1={SESSION_Y0 + i * ROW} x2={width - 12} y2={SESSION_Y0 + i * ROW} stroke="rgba(255,255,255,0.045)" />
          {i === 0 && (
            <text x={10} y={SESSION_Y0 - 18} fill={T.color.textFaint} fontSize={10}>
              会话
            </text>
          )}
        </g>
      ))}
      <rect x={labelW} y={fileBandY} width={width - labelW} height={66} fill="rgba(79,168,160,0.03)" />
      <text x={10} y={fileBandY + 22} fill={T.color.textFaint} fontSize={10}>
        文件
      </text>
      {graph.edges.map((e) => {
        const a = pos.get(e.from)
        const b = pos.get(e.to)
        if (a === undefined || b === undefined) return null
        return (
          <line
            key={e.id}
            data-testid="graph-edge"
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke={edgeColor[e.kind] ?? 'rgba(255,255,255,0.08)'}
            strokeWidth={e.kind === 'sequence' ? 1.1 : 0.9}
            strokeDasharray={e.kind === 'file' || e.kind === 'intent' ? '3 3' : undefined}
          />
        )
      })}
      {graph.nodes.map((n) => {
        const p = pos.get(n.id)
        if (p === undefined) return null
        const selected = selectedId === n.id
        const color = nodeColor(n)
        const r = n.kind === 'session' ? 6.5 : n.kind === 'intent' ? 7.5 : 5
        const stroke = selected ? '#ffffff' : n.actor?.kind === 'ai' ? '#93a1c7' : 'rgba(9,12,16,0.65)'
        const sw = selected ? 2 : n.actor?.kind === 'ai' ? 1.5 : 1
        const showLabel = n.kind === 'intent' || n.kind === 'session' || n.kind === 'external' || n.operation === 'path' || selected
        return (
          <g key={n.id} data-testid="graph-node" data-source={n.source ?? 'terminal'} data-kind={n.kind} onClick={() => onPick(n.id)} style={{ cursor: 'pointer' }}>
            <title>{`${timeLabel(n.t)} · ${KIND_LABEL[n.kind] ?? n.kind} · ${n.source === undefined ? '' : `${SOURCE_LABEL[n.source]} · `}${actorLabel(n.actor)} · ${n.context} · ${opLabel(n.operation)}`}</title>
            {selected && <circle cx={p.x} cy={p.y} r={r + 5} fill="none" stroke={T.color.accent} strokeWidth={1.2} opacity={0.75} />}
            {n.kind === 'file' && n.operation !== 'path' && <rect x={p.x - 4.5} y={p.y - 4.5} width={9} height={9} rx={2} fill={color} stroke={stroke} strokeWidth={sw} />}
            {n.kind === 'approval' && <polygon points={`${p.x},${p.y - 6} ${p.x + 6},${p.y} ${p.x},${p.y + 6} ${p.x - 6},${p.y}`} fill={color} stroke={stroke} strokeWidth={sw} />}
            {n.kind === 'external' && <polygon points={`${p.x},${p.y - 6.5} ${p.x + 6.5},${p.y} ${p.x},${p.y + 6.5} ${p.x - 6.5},${p.y}`} fill={color} stroke={stroke} strokeWidth={sw} />}
            {(n.kind === 'command' || n.kind === 'session' || n.kind === 'intent' || (n.kind === 'file' && n.operation === 'path')) && (
              <circle cx={p.x} cy={p.y} r={r} fill={color} stroke={stroke} strokeWidth={sw} opacity={n.kind === 'intent' ? 0.85 : 1} />
            )}
            {showLabel && (
              <text x={p.x + 10} y={p.y + 3.5} fill={selected ? T.color.text : T.color.textDim} fontSize={10}>
                {(n.label.length > 26 ? `${n.label.slice(0, 26)}…` : n.label).trim()}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}

function NodeDetail({ node, graph, onOpenReplay }: { node: ActivityNode; graph: ActivityGraph | undefined; onOpenReplay: (sessionId: string) => void }): JSX.Element {
  const intents = intentOf(graph, node.intentId)
  const relations = (graph?.edges ?? [])
    .filter((e) => e.from === node.id || e.to === node.id)
    .map((e) => {
      const otherId = e.from === node.id ? e.to : e.from
      const other = graph?.nodes.find((n) => n.id === otherId)
      return { e, other }
    })
    .filter((x) => x.other !== undefined)
    .slice(0, 12)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ width: 8, height: 8, borderRadius: 4, background: nodeColor(node) }} />
        <strong>{KIND_LABEL[node.kind]}</strong>
        <span style={{ color: T.color.textFaint, fontSize: T.font.size.xs }}>{node.id}</span>
      </div>
      {node.source !== undefined && <Field label="数据源" value={SOURCE_LABEL[node.source]} />}
      <Field label="时间" value={timeLabel(node.t) + (node.endT !== undefined ? ` → ${new Date(node.endT).toLocaleTimeString('zh-CN', { hour12: false })}` : '')} />
      <Field label="操作者" value={actorLabel(node.actor)} />
      <Field label="上下文" value={node.context} />
      <Field label="操作" value={opLabel(node.operation)} />
      {node.command !== undefined && <Field label="命令" value={node.command} mono />}
      {node.path !== undefined && <Field label="路径" value={node.path} mono />}
      {node.ref !== undefined && <Field label="引用" value={node.ref} mono />}
      {node.status !== undefined && <Field label="状态" value={node.status} />}
      {node.detail !== undefined && <Field label="详情" value={node.detail} mono />}
      {node.metrics !== undefined && (
        <Field
          label="指标"
          value={Object.entries(node.metrics)
            .map(([k, v]) => `${k}=${v}`)
            .join(' · ')}
        />
      )}
      {node.ms !== undefined && <Field label="耗时" value={`${node.ms} ms`} />}
      {node.durationMs !== undefined && <Field label="耗时" value={`${node.durationMs} ms`} />}
      {node.bytes !== undefined && <Field label="字节" value={String(node.bytes)} />}
      {node.errorCode !== undefined && <Field label="错误" value={node.errorCode} />}
      {node.kind === 'intent' && <Field label="意图" value={`${node.label}`} />}
      {node.sessionId !== undefined && node.sessionId !== '' && (node.source ?? 'terminal') === 'terminal' && (
        <button
          type="button"
          data-testid="activity-open-replay"
          onClick={() => onOpenReplay(node.sessionId as string)}
          style={{ alignSelf: 'flex-start', background: 'transparent', border: `1px solid ${T.color.border}`, borderRadius: T.radius.sm, color: T.color.textDim, fontSize: T.font.size.xs, padding: '3px 8px', cursor: 'pointer' }}
        >
          打开会话回放
        </button>
      )}
      {intents !== undefined && (
        <div>
          <div style={{ color: T.color.textFaint, fontSize: T.font.size.xs, marginTop: 4 }}>意图</div>
          <div style={{ color: '#c9a9c6' }}>
            {intents.label} · 置信度 {Math.round(intents.confidence * 100)}%
          </div>
          <ul style={{ margin: '4px 0 0 16px', padding: 0, color: T.color.textDim, fontSize: T.font.size.xs }}>
            {intents.evidence.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      )}
      <div style={{ color: T.color.textFaint, fontSize: T.font.size.xs, marginTop: 6 }}>关联（{relations.length}）</div>
      {relations.length === 0 && <div style={{ color: T.color.textFaint, fontSize: T.font.size.xs }}>—</div>}
      {relations.map(({ e, other }) => (
        <div key={e.id} style={{ fontSize: T.font.size.xs, color: T.color.textDim, borderBottom: `1px solid ${T.color.border}`, padding: '2px 0' }}>
          <span style={{ color: T.color.textFaint }}>{e.kind}</span> · {other?.label ?? ''}
        </div>
      ))}
    </div>
  )
}

function Field({ label, value, mono }: { label: string; value: string; mono?: boolean }): JSX.Element {
  return (
    <div>
      <div style={{ color: T.color.textFaint, fontSize: T.font.size.xs }}>{label}</div>
      <div style={{ color: T.color.text, wordBreak: 'break-all', fontFamily: mono === true ? T.font.mono : undefined }}>{value}</div>
    </div>
  )
}

function IntentList({ intents, onPick }: { intents: ActivityIntent[]; onPick: (id: string) => void }): JSX.Element {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <strong>意图识别</strong>
      {intents.length === 0 && <div style={{ color: T.color.textFaint, fontSize: T.font.size.xs }}>暂无意图（产生命令/文件活动后自动推断）</div>}
      {intents.map((it) => (
        <button
          key={it.id}
          type="button"
          data-testid="intent-chip"
          onClick={() => onPick(it.id)}
          style={{ textAlign: 'left', background: 'rgba(180,142,173,0.12)', border: '1px solid rgba(180,142,173,0.4)', borderRadius: T.radius.sm, padding: '4px 8px', color: '#d7bde2', cursor: 'pointer', fontSize: T.font.size.xs }}
        >
          <div style={{ fontWeight: 600 }}>
            {it.label} · {Math.round(it.confidence * 100)}%
          </div>
          <div style={{ color: T.color.textFaint }}>
            {new Date(it.tStart).toLocaleTimeString('zh-CN', { hour12: false })} · {it.evidence.length} 条证据
          </div>
        </button>
      ))}
      <div style={{ marginTop: 8, color: T.color.textFaint, fontSize: T.font.size.xs, lineHeight: 1.7 }}>
        图例：命令=圆点，文件=方块（绿上传/蓝下载/红删除/黄建目录），审批=菱形，意图=紫色；AI 操作带紫边。
      </div>
    </div>
  )
}
