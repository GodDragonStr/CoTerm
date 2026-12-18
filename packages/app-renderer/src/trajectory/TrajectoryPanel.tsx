import { useEffect, useMemo, useRef, useState } from 'react'
import type { TrajectoryEvent, TrajectoryKind, TrajectoryQuery, TrajectorySummary } from '../../../app-main/src/trajectory.js'
import { ActivityView } from '../activity/ActivityView.js'
import { T, iconButton } from '../ui/theme.js'

export interface TrajectoryPanelProps {
  width: number
  devices: Array<{ id: string; name: string }>
  /** 打开某会话的只读回放（sessionId 即录制会话 id）。 */
  onOpenSession: (sessionId: string) => void
  onClose: () => void
}

type WindowKey = '15m' | '1h' | '24h' | '7d' | 'all'

const KIND_LABEL: Record<string, string> = {
  'session.start': '连接',
  'session.end': '断开',
  command: '命令',
  'command.done': '结果',
  approval: '审批',
  file: '文件',
}

const KIND_ORDER: TrajectoryKind[] = ['session.start', 'command', 'command.done', 'approval', 'file', 'session.end']

const WINDOWS: Array<{ key: WindowKey; label: string; ms?: number }> = [
  { key: '15m', label: '近 15 分钟', ms: 15 * 60_000 },
  { key: '1h', label: '近 1 小时', ms: 60 * 60_000 },
  { key: '24h', label: '近 24 小时', ms: 24 * 60 * 60_000 },
  { key: '7d', label: '近 7 天', ms: 7 * 24 * 60 * 60_000 },
  { key: 'all', label: '全部时间' },
]

function sinceOf(key: WindowKey): number | undefined {
  const m = WINDOWS.find((w) => w.key === key)?.ms
  return m === undefined ? undefined : Date.now() - m
}

function kindColor(kind: string): string {
  switch (kind) {
    case 'session.start':
      return T.color.success
    case 'session.end':
      return T.color.textFaint
    case 'approval':
      return T.color.warn
    case 'command.done':
      return T.color.accent
    case 'file':
      return T.color.accent
    default:
      return T.color.textDim
  }
}

function formatTime(t: number): string {
  const d = new Date(t)
  const now = new Date()
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
  return sameDay
    ? d.toLocaleTimeString('zh-CN', { hour12: false })
    : `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${d.toLocaleTimeString('zh-CN', { hour12: false })}`
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

/** 轨迹面板（AI 感知器的人类侧视图）：时间线 + 摘要 + 过滤 + 跳回放。 */
export function TrajectoryPanel({ width, devices, onOpenSession, onClose }: TrajectoryPanelProps): JSX.Element {
  const [view, setView] = useState<'timeline' | 'graph' | 'summary'>('timeline')
  const [deviceId, setDeviceId] = useState('')
  const [kind, setKind] = useState<'all' | TrajectoryKind>('all')
  const [timeWindow, setTimeWindow] = useState<WindowKey>('all')
  const [q, setQ] = useState('')
  const [auto, setAuto] = useState(true)
  const [tick, setTick] = useState(0)
  const [events, setEvents] = useState<TrajectoryEvent[]>([])
  const [summary, setSummary] = useState<TrajectorySummary | undefined>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const nameOf = useMemo(() => {
    const m = new Map<string, string>()
    for (const d of devices) m.set(d.id, d.name)
    return (id: string | undefined): string => (id === undefined ? '' : (m.get(id) ?? id))
  }, [devices])

  const filters = useMemo<TrajectoryQuery>(() => {
    const since = sinceOf(timeWindow)
    return {
      ...(deviceId === '' ? {} : { deviceId }),
      ...(kind === 'all' ? {} : { kinds: [kind] }),
      ...(since === undefined ? {} : { since }),
      ...(q.trim() === '' ? {} : { q: q.trim() }),
    }
  }, [deviceId, kind, timeWindow, q])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    if (debounceRef.current !== undefined) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      void Promise.resolve()
        .then(() => window.coterm?.queryTrajectory?.({ ...filters, limit: 500 }))
        .then((list) => {
          if (cancelled) return
          setEvents((list ?? []) as TrajectoryEvent[])
          setError(undefined)
        })
        .catch((err: unknown) => {
          if (!cancelled) setError(err instanceof Error ? err.message : String(err))
        })
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }, 160)
    return () => {
      cancelled = true
      if (debounceRef.current !== undefined) clearTimeout(debounceRef.current)
    }
  }, [filters, tick])

  useEffect(() => {
    let cancelled = false
    void Promise.resolve()
      .then(() => window.coterm?.summaryTrajectory?.(filters))
      .then((s) => {
        if (!cancelled) setSummary(s as TrajectorySummary | undefined)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [filters, tick])

  useEffect(() => {
    if (!auto) return
    const id = setInterval(() => setTick((v) => v + 1), 2500)
    return () => clearInterval(id)
  }, [auto])

  const refresh = (): void => setTick((v) => v + 1)

  const eventMeta = (ev: TrajectoryEvent): string => {
    switch (ev.kind) {
      case 'session.start': {
        const endpoint = ev.host === undefined || ev.host === ''
          ? ''
          : ` · ${ev.host}${ev.port === undefined || ev.port === 0 ? '' : `:${ev.port}`}`
        const user = ev.user === undefined || ev.user === '' ? '' : ` · ${ev.user}`
        return `${nameOf(ev.deviceId)}${ev.protocol === undefined ? '' : ` · ${ev.protocol}`}${endpoint}${user}`
      }
      case 'session.end':
        return ev.reason === undefined || ev.reason === '' ? '会话关闭' : `原因：${ev.reason}`
      case 'command':
        return ev.origin === undefined || ev.origin === '' ? '命令' : `来源：${ev.origin}`
      case 'command.done':
        return `耗时 ${ev.ms ?? 0}ms`
      case 'approval': {
        const map: Record<string, string> = {
          'command.pending_approval': '待确认',
          'command.approved': '已批准',
          'command.rejected': '已拒绝',
        }
        return `${map[ev.decision ?? ''] ?? ev.decision ?? '审批'}${ev.reason === undefined ? '' : ` · ${ev.reason}`}`
      }
      case 'file':
        return `${ev.op ?? 'file'}${ev.bytes === undefined ? '' : ` · ${formatBytes(ev.bytes)}`}`
      default:
        return ''
    }
  }

  const labelOfEvent = (ev: TrajectoryEvent): string => {
    switch (ev.kind) {
      case 'session.start':
        return '建立连接'
      case 'session.end':
        return '断开连接'
      case 'command':
        return ev.command ?? ''
      case 'command.done':
        return ev.errorCode === undefined
          ? ev.timedOut === true ? '执行超时' : '执行完成'
          : `错误 ${ev.errorCode}${ev.timedOut === true ? ' · 超时' : ''}`
      case 'approval':
        return ev.command ?? ''
      case 'file':
        return ev.path ?? ''
      default:
        return ''
    }
  }

  const actorLabel = (ev: TrajectoryEvent): string => {
    if (ev.actor === undefined) return ''
    return ev.actor.kind === 'ai' ? `AI${ev.actor.name === undefined || ev.actor.name === '' ? '' : `:${ev.actor.name}`}` : '我'
  }

  const rowStyle: React.CSSProperties = {
    padding: `${T.space.sm}px ${T.space.md}px`,
    borderBottom: `1px solid ${T.color.border}`,
    fontSize: T.font.size.sm,
  }
  const selectStyle: React.CSSProperties = {
    background: T.color.bg,
    color: T.color.text,
    border: `1px solid ${T.color.border}`,
    borderRadius: T.radius.sm,
    padding: '4px 6px',
    fontSize: T.font.size.xs,
    outline: 'none',
    minWidth: 0,
  }
  const tabStyle = (on: boolean): React.CSSProperties => ({
    ...iconButton,
    background: on ? T.color.accentSoft : 'transparent',
    border: `1px solid ${on ? T.color.accentBorder : 'transparent'}`,
    color: on ? T.color.accent : T.color.textDim,
    fontWeight: on ? 600 : 400,
  })
  const total = summary?.total ?? events.length
  const errorCount = summary?.errors.reduce((n, e) => n + e.count, 0) ?? 0
  const maxHour = Math.max(1, ...(summary?.hourly ?? [0]))
  const reversed = useMemo(() => [...events].reverse(), [events])

  return (
    <aside
      data-testid="trajectory-panel"
      style={{
        width,
        flex: `0 0 ${width}px`,
        borderLeft: `1px solid ${T.color.border}`,
        background: T.color.panel,
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        minWidth: 0,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: `${T.space.sm}px ${T.space.md}px`, borderBottom: `1px solid ${T.color.border}` }}>
        <strong style={{ marginRight: 'auto', fontSize: T.font.size.md, letterSpacing: 0.2 }}>轨迹</strong>
        <button type="button" data-testid="trajectory-view-timeline" style={tabStyle(view === 'timeline')} onClick={() => setView('timeline')}>
          时间线
        </button>
        <button type="button" data-testid="trajectory-view-graph" style={tabStyle(view === 'graph')} onClick={() => setView('graph')}>
          图谱
        </button>
        <button type="button" data-testid="trajectory-view-summary" style={tabStyle(view === 'summary')} onClick={() => setView('summary')}>
          摘要
        </button>
        <button type="button" style={iconButton} onClick={onClose}>
          关闭
        </button>
      </div>

      {view !== 'graph' && (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: T.space.sm, borderBottom: `1px solid ${T.color.border}` }}>
        <div style={{ display: 'flex', gap: 6 }}>
          <select aria-label="按设备筛选" value={deviceId} onChange={(e) => setDeviceId(e.target.value)} style={{ ...selectStyle, flex: 1 }}>
            <option value="">全部设备</option>
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <select aria-label="按类型筛选" value={kind} onChange={(e) => setKind(e.target.value as 'all' | TrajectoryKind)} style={{ ...selectStyle, flex: 1 }}>
            <option value="all">全部类型</option>
            {KIND_ORDER.map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k] ?? k}
              </option>
            ))}
          </select>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <select aria-label="时间范围" value={timeWindow} onChange={(e) => setTimeWindow(e.target.value as WindowKey)} style={{ ...selectStyle, flex: 1 }}>
            {WINDOWS.map((w) => (
              <option key={w.key} value={w.key}>
                {w.label}
              </option>
            ))}
          </select>
          <button type="button" onClick={refresh} style={{ ...iconButton, border: `1px solid ${T.color.border}`, color: T.color.textDim }} title="立即刷新轨迹">
            刷新
          </button>
          <button
            type="button"
            onClick={() => setAuto((v) => !v)}
            style={{ ...iconButton, border: `1px solid ${auto ? T.color.accentBorder : T.color.border}`, color: auto ? T.color.accent : T.color.textDim, background: auto ? T.color.accentSoft : 'transparent' }}
            title="每 2.5 秒自动刷新"
          >
            {auto ? '● 实时' : '○ 实时'}
          </button>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索命令或文件路径"
            style={{
              flex: 1,
              minWidth: 0,
              background: T.color.bg,
              color: T.color.text,
              border: `1px solid ${T.color.border}`,
              borderRadius: T.radius.sm,
              padding: '5px 8px',
              fontSize: T.font.size.xs,
              outline: 'none',
            }}
          />
          {q !== '' && (
            <button type="button" onClick={() => setQ('')} style={iconButton} title="清空搜索">
              清空
            </button>
          )}
        </div>
      </div>
      )}

      {view !== 'graph' && error !== undefined && (
        <div style={{ padding: `6px ${T.space.md}px`, color: T.color.danger, background: T.color.dangerBg, fontSize: T.font.size.xs, borderBottom: `1px solid ${T.color.border}` }}>
          查询失败：{error}
        </div>
      )}

      {view === 'graph' ? (
        <div data-testid="trajectory-graph" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <ActivityView embedded sessions={devices} onOpenReplay={onOpenSession} />
        </div>
      ) : view === 'timeline' ? (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: `5px ${T.space.md}px`, borderBottom: `1px solid ${T.color.border}`, fontSize: T.font.size.xs, color: T.color.textFaint }}>
            <span style={{ flex: 1 }}>
              共 {total} 条{events.length < total ? ` · 显示最近 ${events.length} 条` : ''}
            </span>
            {loading && <span style={{ color: T.color.accent }}>同步中…</span>}
          </div>
          <div style={{ overflow: 'auto', flex: 1, minHeight: 0 }} data-testid="trajectory-timeline">
            {!loading && events.length === 0 && (
              <div style={{ margin: T.space.md, padding: T.space.md, borderRadius: T.radius.md, border: `1px dashed ${T.color.border}`, color: T.color.textFaint, fontSize: T.font.size.sm, textAlign: 'center' }}>
                暂无轨迹
                <div style={{ marginTop: 4, fontSize: T.font.size.xs }}>连接设备并执行命令、文件操作或审批后在此出现</div>
              </div>
            )}
            {reversed.map((ev) => {
              const color = kindColor(ev.kind)
              const actor = actorLabel(ev)
              const clickable = ev.sessionId !== ''
              const isError = ev.kind === 'command.done' && ev.errorCode !== undefined
              return (
                <div
                  key={ev.seq}
                  data-testid="trajectory-row"
                  role={clickable ? 'button' : undefined}
                  tabIndex={clickable ? 0 : undefined}
                  className="ct-traj-row"
                  title={clickable ? '点击打开该会话回放' : undefined}
                  style={{ ...rowStyle, cursor: clickable ? 'pointer' : 'default' }}
                  onClick={() => {
                    if (clickable) onOpenSession(ev.sessionId)
                  }}
                  onKeyDown={(e) => {
                    if (clickable && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault()
                      onOpenSession(ev.sessionId)
                    }
                  }}
                >
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span style={{ fontFamily: T.font.mono, fontSize: T.font.size.xs, color: T.color.textFaint }}>{formatTime(ev.t)}</span>
                    <span style={{ fontSize: 10, fontWeight: 600, padding: '1px 6px', borderRadius: 999, color, background: `${color}1c`, border: `1px solid ${color}33` }}>
                      {KIND_LABEL[ev.kind] ?? ev.kind}
                    </span>
                    {actor !== '' && (
                      <span style={{ fontSize: 10, color: ev.actor?.kind === 'ai' ? '#d7bde2' : T.color.textFaint, background: ev.actor?.kind === 'ai' ? '#b48ead22' : 'transparent', padding: ev.actor?.kind === 'ai' ? '1px 5px' : 0, borderRadius: 999 }}>
                        {actor}
                      </span>
                    )}
                    <span style={{ marginLeft: 'auto', fontSize: 10, color: isError ? T.color.danger : T.color.textFaint, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '55%' }} title={eventMeta(ev)}>
                      {eventMeta(ev)}
                    </span>
                  </div>
                  <div style={{ marginTop: 3, wordBreak: 'break-all', fontFamily: ev.kind === 'command' || ev.kind === 'file' ? T.font.mono : undefined, fontSize: ev.kind === 'command' || ev.kind === 'file' ? T.font.size.xs : T.font.size.sm, color: isError ? T.color.danger : ev.actor?.kind === 'ai' ? '#d7bde2' : T.color.text, lineHeight: 1.5 }}>
                    {labelOfEvent(ev)}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ) : (
        <div style={{ overflow: 'auto', flex: 1, minHeight: 0, padding: T.space.md, fontSize: T.font.size.sm }} data-testid="trajectory-summary">
          {summary === undefined ? (
            <div style={{ color: T.color.textFaint }}>暂无摘要</div>
          ) : (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 6, marginBottom: T.space.md }}>
                <StatCard label="事件" value={summary.total} color={T.color.text} />
                <StatCard label="命令" value={summary.byKind['command'] ?? 0} color={T.color.accent} />
                <StatCard label="文件" value={summary.byKind['file'] ?? 0} color={T.color.accent} />
                <StatCard label="错误" value={errorCount} color={errorCount > 0 ? T.color.danger : T.color.success} />
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: T.space.md }}>
                {Object.entries(summary.byKind).map(([k, v]) => (
                  <span key={k} style={{ fontSize: T.font.size.xs, padding: '2px 7px', borderRadius: 999, border: `1px solid ${T.color.border}`, color: T.color.textDim }}>
                    {KIND_LABEL[k] ?? k} <strong style={{ color: T.color.text }}>{v}</strong>
                  </span>
                ))}
              </div>
              {summary.firstAt !== null && summary.lastAt !== null && (
                <div style={{ marginBottom: T.space.md, fontSize: T.font.size.xs, color: T.color.textFaint }}>
                  时间跨度：{new Date(summary.firstAt).toLocaleString('zh-CN', { hour12: false })} — {new Date(summary.lastAt).toLocaleString('zh-CN', { hour12: false })}
                </div>
              )}
              <div style={{ marginBottom: T.space.md }}>
                <div style={{ color: T.color.textDim, fontSize: T.font.size.xs, marginBottom: T.space.xs }}>活跃时段（按小时）</div>
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 52, padding: '4px 0', borderBottom: `1px solid ${T.color.border}` }}>
                  {summary.hourly.map((n, h) => (
                    <div
                      key={h}
                      title={`${String(h).padStart(2, '0')}:00 · ${n} 条`}
                      style={{
                        flex: 1,
                        height: `${Math.max(n === 0 ? 2 : 12, Math.round((n / maxHour) * 100))}%`,
                        minHeight: 2,
                        borderRadius: '2px 2px 0 0',
                        background: n === 0 ? T.color.border : T.color.accent,
                        opacity: n === 0 ? 0.5 : 0.45 + (n / maxHour) * 0.55,
                      }}
                    />
                  ))}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: T.color.textFaint, marginTop: 2 }}>
                  <span>00</span>
                  <span>06</span>
                  <span>12</span>
                  <span>18</span>
                  <span>23</span>
                </div>
              </div>
              <SummaryList title="命令 Top" rows={summary.topCommands.map((x) => [x.command, String(x.count)])} />
              <SummaryList title="文件路径 Top" rows={summary.topPaths.map((x) => [x.path, String(x.count)])} />
              <SummaryList title="错误码 Top" rows={summary.errors.map((x) => [x.code, String(x.count)])} />
            </>
          )}
        </div>
      )}
    </aside>
  )
}

function StatCard({ label, value, color }: { label: string; value: number; color: string }): JSX.Element {
  return (
    <div style={{ padding: '7px 8px', borderRadius: T.radius.md, background: T.color.panelAlt, border: `1px solid ${T.color.border}`, minWidth: 0 }}>
      <div style={{ fontSize: 10, color: T.color.textFaint, marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: T.font.size.lg, fontWeight: 600, color, fontVariantNumeric: 'tabular-nums' }}>{value}</div>
    </div>
  )
}

function SummaryList({ title, rows }: { title: string; rows: Array<[string, string]> }): JSX.Element {
  return (
    <div style={{ marginBottom: T.space.md }}>
      <div style={{ color: T.color.textDim, fontSize: T.font.size.xs, fontWeight: 600, marginBottom: T.space.xs }}>{title}</div>
      {rows.length === 0 && <div style={{ color: T.color.textFaint, fontSize: T.font.size.xs }}>—</div>}
      {rows.map(([k, v], i) => (
        <div key={`${i}-${k}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: T.space.sm, padding: '4px 0', borderBottom: `1px solid ${T.color.border}` }}>
          <span style={{ fontFamily: T.font.mono, fontSize: T.font.size.xs, color: T.color.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={k}>
            {k}
          </span>
          <span style={{ color: T.color.textDim, flex: '0 0 auto', fontSize: T.font.size.xs, background: T.color.panelAlt, borderRadius: 999, padding: '1px 7px' }}>{v}</span>
        </div>
      ))}
    </div>
  )
}
