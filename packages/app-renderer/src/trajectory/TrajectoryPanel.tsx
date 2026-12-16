import { useEffect, useMemo, useRef, useState } from 'react'
import type { TrajectoryEvent, TrajectoryKind, TrajectorySummary } from '../../../app-main/src/trajectory.js'
import { T, iconButton } from '../ui/theme.js'

export interface TrajectoryPanelProps {
  width: number
  devices: Array<{ id: string; name: string }>
  /** 打开某会话的只读回放（sessionId 即录制会话 id）。 */
  onOpenSession: (sessionId: string) => void
  onClose: () => void
}

const KIND_LABEL: Record<string, string> = {
  'session.start': '连接',
  'session.end': '断开',
  command: '命令',
  'command.done': '结果',
  approval: '审批',
  file: '文件',
}

function kindColor(kind: string): string {
  switch (kind) {
    case 'session.start':
      return T.color.success
    case 'session.end':
      return T.color.textFaint
    case 'approval':
      return T.color.warn
    case 'file':
      return T.color.accent
    default:
      return T.color.textDim
  }
}

/** 轨迹面板（AI 感知器的人类侧视图）：时间线 + 摘要 + 过滤 + 跳回放。 */
export function TrajectoryPanel({ width, devices, onOpenSession, onClose }: TrajectoryPanelProps): JSX.Element {
  const [view, setView] = useState<'timeline' | 'summary'>('timeline')
  const [deviceId, setDeviceId] = useState('')
  const [kind, setKind] = useState<'all' | TrajectoryKind>('all')
  const [q, setQ] = useState('')
  const [events, setEvents] = useState<TrajectoryEvent[]>([])
  const [summary, setSummary] = useState<TrajectorySummary | undefined>()
  const [loading, setLoading] = useState(false)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const nameOf = useMemo(() => {
    const m = new Map<string, string>()
    for (const d of devices) m.set(d.id, d.name)
    return (id: string | undefined): string => (id === undefined ? '' : (m.get(id) ?? id))
  }, [devices])

  useEffect(() => {
    if (debounceRef.current !== undefined) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      setLoading(true)
      const query = {
        ...(deviceId === '' ? {} : { deviceId }),
        ...(kind === 'all' ? {} : { kinds: [kind] }),
        ...(q.trim() === '' ? {} : { q: q.trim() }),
        limit: 500,
      }
      void Promise.resolve(window.coterm?.queryTrajectory?.(query))
        .then((list) => setEvents((list ?? []) as TrajectoryEvent[]))
        .finally(() => setLoading(false))
    }, 200)
    return () => {
      if (debounceRef.current !== undefined) clearTimeout(debounceRef.current)
    }
  }, [deviceId, kind, q])

  useEffect(() => {
    void Promise.resolve(window.coterm?.summaryTrajectory?.(deviceId === '' ? {} : { deviceId })).then((s) =>
      setSummary(s as TrajectorySummary | undefined),
    )
  }, [deviceId])

  const showSummary = (): void => {
    setView('summary')
    void Promise.resolve(window.coterm?.summaryTrajectory?.(deviceId === '' ? {} : { deviceId })).then((s) =>
      setSummary(s as TrajectorySummary | undefined),
    )
  }

  const labelOfEvent = (ev: TrajectoryEvent): string => {
    switch (ev.kind) {
      case 'session.start':
        return `连接 ${nameOf(ev.deviceId)}`
      case 'session.end':
        return `断开${ev.reason === undefined ? '' : `（${ev.reason}）`}`
      case 'command':
        return ev.command ?? ''
      case 'command.done':
        return `完成 ${ev.ms ?? 0}ms${ev.errorCode === undefined ? '' : ` · 错误 ${ev.errorCode}`}${ev.timedOut === true ? ' · 超时' : ''}`
      case 'approval':
        return `${ev.decision?.replace('command.', '') ?? ''} · ${ev.command ?? ''}`
      case 'file':
        return `${ev.op ?? ''} ${ev.path ?? ''}${ev.bytes === undefined ? '' : ` (${ev.bytes}B)`}`
      default:
        return ''
    }
  }

  const rowStyle: React.CSSProperties = { padding: `${T.space.xs}px ${T.space.md}px`, borderBottom: `1px solid ${T.color.border}`, cursor: 'pointer', fontSize: T.font.size.sm }

  return (
    <aside data-testid="trajectory-panel" style={{ width, flex: `0 0 ${width}px`, borderLeft: `1px solid ${T.color.border}`, background: T.color.panel, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: T.space.xs, padding: `${T.space.sm}px ${T.space.md}px`, borderBottom: `1px solid ${T.color.border}` }}>
        <strong style={{ marginRight: 'auto' }}>轨迹</strong>
        <button type="button" style={{ ...iconButton, background: view === 'timeline' ? T.color.panelAlt : 'transparent' }} onClick={() => setView('timeline')}>
          时间线
        </button>
        <button type="button" style={{ ...iconButton, background: view === 'summary' ? T.color.panelAlt : 'transparent' }} onClick={showSummary}>
          摘要
        </button>
        <button type="button" style={iconButton} onClick={onClose}>
          关闭
        </button>
      </div>
      <div style={{ display: 'flex', gap: T.space.xs, padding: T.space.xs, borderBottom: `1px solid ${T.color.border}`, flexWrap: 'wrap' }}>
        <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)} style={{ flex: 1, minWidth: 90, background: T.color.bg, color: T.color.text, border: `1px solid ${T.color.border}`, borderRadius: T.radius.sm, padding: '4px 6px', fontSize: T.font.size.sm }}>
          <option value="">全部设备</option>
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <select value={kind} onChange={(e) => setKind(e.target.value as 'all' | TrajectoryKind)} style={{ background: T.color.bg, color: T.color.text, border: `1px solid ${T.color.border}`, borderRadius: T.radius.sm, padding: '4px 6px', fontSize: T.font.size.sm }}>
          <option value="all">全部类型</option>
          <option value="command">命令</option>
          <option value="file">文件</option>
          <option value="approval">审批</option>
          <option value="session.start">会话</option>
        </select>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="关键字（命令/路径）" style={{ flex: 1, minWidth: 120, background: T.color.bg, color: T.color.text, border: `1px solid ${T.color.border}`, borderRadius: T.radius.sm, padding: '4px 8px', fontSize: T.font.size.sm }} />
      </div>

      {view === 'timeline' ? (
        <div style={{ overflow: 'auto', flex: 1, minHeight: 0 }} data-testid="trajectory-timeline">
          {loading && <div style={{ padding: T.space.md, color: T.color.textFaint, fontSize: T.font.size.sm }}>加载中…</div>}
          {!loading && events.length === 0 && <div style={{ padding: T.space.md, color: T.color.textFaint, fontSize: T.font.size.sm }}>暂无轨迹（连接设备并操作后在此出现）</div>}
          {[...events].reverse().map((ev) => (
            <div
              key={ev.seq}
              data-testid="trajectory-row"
              style={{ ...rowStyle, color: T.color.text }}
              onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.04)' }}
              onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent' }}
              onClick={() => { if (ev.sessionId !== '') onOpenSession(ev.sessionId) }}
            >
              <div style={{ display: 'flex', gap: T.space.xs, alignItems: 'baseline' }}>
                <span style={{ fontFamily: T.font.mono, fontSize: T.font.size.xs, color: T.color.textFaint }}>{new Date(ev.t).toLocaleTimeString('zh-CN', { hour12: false })}</span>
                <span style={{ fontSize: 10, padding: '0 5px', borderRadius: 999, border: `1px solid ${kindColor(ev.kind)}`, color: kindColor(ev.kind) }}>{KIND_LABEL[ev.kind] ?? ev.kind}</span>
                {ev.actor !== undefined && (
                  <span style={{ fontSize: 10, color: ev.actor.kind === 'ai' ? '#b48ead' : T.color.textFaint }}>{ev.actor.kind === 'ai' ? `AI:${ev.actor.name ?? ''}` : '我'}</span>
                )}
              </div>
              <div style={{ marginTop: 2, wordBreak: 'break-all', color: ev.actor?.kind === 'ai' ? '#d7bde2' : T.color.text }}>{labelOfEvent(ev)}</div>
            </div>
          ))}
        </div>
      ) : (
        <div style={{ overflow: 'auto', flex: 1, minHeight: 0, padding: T.space.md, fontSize: T.font.size.sm }} data-testid="trajectory-summary">
          {summary === undefined ? (
            <div style={{ color: T.color.textFaint }}>暂无摘要</div>
          ) : (
            <>
              <div style={{ color: T.color.textDim, marginBottom: T.space.sm }}>共 {summary.total} 条 · {Object.entries(summary.byKind).map(([k, v]) => `${KIND_LABEL[k] ?? k} ${v}`).join(' · ')}</div>
              <SummaryList title="命令 Top" rows={summary.topCommands.map((x) => [`${x.command}`, `${x.count}`])} />
              <SummaryList title="文件路径 Top" rows={summary.topPaths.map((x) => [`${x.path}`, `${x.count}`])} />
              <SummaryList title="错误码 Top" rows={summary.errors.map((x) => [`${x.code}`, `${x.count}`])} />
            </>
          )}
        </div>
      )}
    </aside>
  )
}

function SummaryList({ title, rows }: { title: string; rows: Array<[string, string]> }): JSX.Element {
  return (
    <div style={{ marginBottom: T.space.md }}>
      <div style={{ color: T.color.textFaint, fontSize: T.font.size.xs, marginBottom: T.space.xs }}>{title}</div>
      {rows.length === 0 && <div style={{ color: T.color.textFaint, fontSize: T.font.size.xs }}>—</div>}
      {rows.map(([k, v], i) => (
        <div key={`${i}-${k}`} style={{ display: 'flex', justifyContent: 'space-between', gap: T.space.sm, padding: '2px 0', borderBottom: `1px solid ${T.color.border}` }}>
          <span style={{ fontFamily: T.font.mono, fontSize: T.font.size.xs, color: T.color.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{k}</span>
          <span style={{ color: T.color.textDim, flex: '0 0 auto' }}>{v}</span>
        </div>
      ))}
    </div>
  )
}
