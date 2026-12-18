import { windowIdOf, type AiActivity, type PendingApproval } from '../../../app-main/src/ipc/contract.js'
import { T, buttonBase, iconButton, primaryButton } from '../ui/theme.js'

export interface AiPanelProps {
  approvals: PendingApproval[]
  feed: AiActivity[]
  onResolve: (approvalId: string, decision: 'approve' | 'reject') => void
  onCancel?: (sessionId: string, cmdId: string) => void
  onClose: () => void
  /** 面板宽度（可拖拽调整）。 */
  width?: number
}

const STATUS_LABEL: Record<NonNullable<AiActivity['status']>, string> = {
  running: '执行中',
  ok: '完成',
  timeout: '超时',
  cancelled: '已取消',
  error: '失败',
}

const STATUS_COLOR: Record<NonNullable<AiActivity['status']>, string> = {
  running: T.color.accent,
  ok: T.color.success,
  timeout: T.color.warn,
  cancelled: T.color.textFaint,
  error: T.color.danger,
}

function timeOf(t: number): string {
  return new Date(t).toTimeString().slice(0, 8)
}

function formatElapsed(ms: number): string {
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`
}

function windowTag(windowId: string | undefined, title: string | undefined, sessionId?: string): { id: string; title: string } {
  const id =
    windowId !== undefined && windowId !== ''
      ? windowId
      : sessionId !== undefined && sessionId !== ''
        ? windowIdOf(sessionId)
        : '未知窗口'
  const label = title !== undefined && title.trim() !== '' ? title.trim() : ''
  return { id, title: label === '' ? '未命名窗口' : label }
}

function WindowBadge(props: { windowId: string | undefined; windowTitle: string | undefined; sessionId?: string }): JSX.Element {
  const tag = windowTag(props.windowId, props.windowTitle, props.sessionId)
  return (
    <span
      data-testid="ai-window-badge"
      data-window-id={tag.id}
      title={`窗口 ${tag.id} · ${tag.title}`}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        maxWidth: '100%',
        padding: '1px 6px',
        borderRadius: 999,
        border: `1px solid ${T.color.borderStrong}`,
        background: T.color.panelAlt,
        color: T.color.textDim,
        fontFamily: T.font.mono,
        fontSize: 10,
        lineHeight: '16px',
        whiteSpace: 'nowrap',
      }}
    >
      <span style={{ color: T.color.accent }}>{tag.id}</span>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{tag.title}</span>
    </span>
  )
}

function IntentLine(props: { intent: string | undefined; fallback: string; testId?: string }): JSX.Element {
  const text = props.intent !== undefined && props.intent.trim() !== '' ? props.intent.trim() : props.fallback
  return (
    <div
      data-testid={props.testId ?? 'ai-intent'}
      title={text}
      style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, margin: '4px 0 5px' }}
    >
      <span
        style={{
          flex: '0 0 auto',
          padding: '0 5px',
          borderRadius: 4,
          background: `${T.color.accent}14`,
          color: T.color.accent,
          fontSize: 10,
          lineHeight: '16px',
        }}
      >
        意图
      </span>
      <span
        style={{
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          color: T.color.textDim,
          fontSize: T.font.size.sm,
          lineHeight: '18px',
        }}
      >
        {text}
      </span>
    </div>
  )
}

/**
 * AI 活动侧栏（人机共视）：人类在此看到 AI/Agent 下发的每条命令和操作意图，
 * 并对待审批的危险命令做批准/拒绝。挂起期间命令不会发给设备。
 */
export function AiPanel({ approvals, feed, onResolve, onCancel, onClose, width = 340 }: AiPanelProps): JSX.Element {
  const running = feed.filter((item) => item.status === 'running')
  const runningWindows = Array.from(
    new Set(
      running.map((item) => {
        const tag = windowTag(item.windowId, item.windowTitle, item.sessionId)
        return `${tag.id}\u0000${tag.title}`
      }),
    ),
  ).map((key) => {
    const [id, title] = key.split('\u0000')
    return { id: id ?? '', title: title ?? '' }
  })
  const concurrent = runningWindows.length > 1
  return (
    <aside
      data-testid="ai-panel"
      style={{
        width,
        flex: `0 0 ${width}px`,
        borderLeft: `1px solid ${T.color.border}`,
        background: T.color.panel,
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: `${T.space.sm}px ${T.space.md}px`,
          borderBottom: `1px solid ${T.color.border}`,
          color: T.color.textDim,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'baseline', gap: T.space.sm, minWidth: 0 }}>
          <strong style={{ fontSize: T.font.size.md, color: T.color.text, fontWeight: 600 }}>AI 活动</strong>
          <span style={{ fontSize: T.font.size.xs, color: T.color.textFaint }}>人机共视</span>
        </div>
        <button type="button" style={iconButton} onClick={onClose} title="收起 AI 活动面板">
          关闭
        </button>
      </div>
      <div
        data-testid="ai-concurrency"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: T.space.sm,
          flexWrap: 'wrap',
          padding: `${T.space.xs}px ${T.space.md}px`,
          borderBottom: `1px solid ${T.color.border}`,
          background: T.color.bg,
          fontSize: T.font.size.xs,
          color: T.color.textDim,
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: 3,
              background: running.length > 0 ? T.color.accent : T.color.borderStrong,
            }}
          />
          执行中 {running.length}
        </span>
        <span>待确认 {approvals.length}</span>
        <span>记录 {feed.length}</span>
        {concurrent && (
          <span data-testid="ai-concurrent-windows" style={{ color: T.color.accent }}>
            并发 {runningWindows.length} 个窗口
          </span>
        )}
        {runningWindows.map((w) => (
          <span
            key={w.id}
            data-testid="ai-running-window"
            data-window-id={w.id}
            style={{
              padding: '1px 5px',
              borderRadius: 999,
              border: `1px solid ${T.color.border}`,
              fontFamily: T.font.mono,
              fontSize: 10,
              color: T.color.textDim,
            }}
          >
            {w.id}
            {w.title !== '' ? ` · ${w.title}` : ''}
          </span>
        ))}
      </div>
      <div style={{ overflow: 'auto', flex: 1, minHeight: 0, padding: T.space.md }}>
        {approvals.length > 0 && (
          <div data-testid="ai-approvals" style={{ marginBottom: T.space.md }}>
            <div style={{ color: T.color.warn, fontSize: T.font.size.xs, fontWeight: 600, marginBottom: T.space.xs }}>
              待确认的危险命令（未确认不会发送）
            </div>
            {approvals.map((a) => (
              <div
                key={a.approvalId}
                data-testid={`ai-approval-${a.approvalId}`}
                style={{
                  border: `1px solid ${T.color.border}`,
                  borderLeft: `3px solid ${T.color.warn}`,
                  borderRadius: 8,
                  padding: T.space.sm,
                  marginBottom: T.space.sm,
                  background: T.color.panelAlt,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: T.space.xs }}>
                  <WindowBadge windowId={a.windowId} windowTitle={a.windowTitle} sessionId={a.sessionId} />
                  <span style={{ color: T.color.textFaint, fontSize: T.font.size.xs }}>
                    {a.actor.name ?? 'AI'} · {a.reason}
                  </span>
                </div>
                <IntentLine intent={a.actor.intent} fallback="执行危险命令" testId="ai-approval-intent" />
                <div style={{ fontFamily: T.font.mono, color: T.color.text, fontSize: T.font.size.sm, wordBreak: 'break-all' }}>
                  {a.command}
                </div>
                <div style={{ display: 'flex', gap: T.space.xs, marginTop: T.space.sm }}>
                  <button
                    type="button"
                    data-testid={`ai-approve-${a.approvalId}`}
                    style={{ ...primaryButton, padding: '3px 10px', fontSize: T.font.size.xs }}
                    onClick={() => onResolve(a.approvalId, 'approve')}
                  >
                    批准执行
                  </button>
                  <button
                    type="button"
                    data-testid={`ai-reject-${a.approvalId}`}
                    style={{ ...buttonBase, padding: '3px 10px', fontSize: T.font.size.xs }}
                    onClick={() => onResolve(a.approvalId, 'reject')}
                  >
                    拒绝
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div style={{ color: T.color.textFaint, fontSize: T.font.size.xs, marginBottom: T.space.xs }}>最近操作</div>
        {feed.length === 0 && <div style={{ fontSize: T.font.size.sm, color: T.color.textFaint }}>暂无 AI 操作</div>}
        {feed.map((item, i) => {
          const status = item.status
          const hasMetrics = item.elapsedMs !== undefined || item.lineCount !== undefined
          const isRunning = status === 'running'
          const isOperation = item.kind === 'operation'
          const tag = windowTag(item.windowId, item.windowTitle, item.sessionId)
          const cancelSessionId = item.sessionId
          return (
            <div
              key={item.cmdId ?? `${item.kind ?? 'cmd'}-${item.t}-${i}`}
              data-testid="ai-feed-item"
              data-kind={item.kind ?? 'command'}
              data-status={status ?? 'record'}
              data-window-id={tag.id}
              style={{
                padding: `${T.space.sm}px 0`,
                borderBottom: `1px solid ${T.color.border}`,
                borderLeft: isRunning ? `2px solid ${T.color.accent}` : '2px solid transparent',
                paddingLeft: T.space.sm,
                fontSize: T.font.size.sm,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 5 }}>
                <span style={{ color: T.color.textFaint, fontFamily: T.font.mono, fontSize: T.font.size.xs }}>{timeOf(item.t)}</span>
                <WindowBadge windowId={item.windowId} windowTitle={item.windowTitle} sessionId={item.sessionId} />
                <span style={{ color: T.color.textDim, fontSize: T.font.size.xs }}>{item.name ?? 'AI'}</span>
                {status !== undefined && (
                  <span
                    data-testid="ai-feed-status"
                    style={{
                      color: STATUS_COLOR[status],
                      background: `${STATUS_COLOR[status]}14`,
                      borderRadius: 999,
                      padding: '0 6px',
                      fontSize: 10,
                      lineHeight: '18px',
                    }}
                  >
                    {isOperation && status === 'ok' ? '已执行' : STATUS_LABEL[status]}
                  </span>
                )}
                {onCancel !== undefined && status === 'running' && item.cmdId !== undefined && cancelSessionId !== undefined && (
                  <button
                    type="button"
                    data-testid="ai-cancel-command"
                    style={{ ...buttonBase, marginLeft: 'auto', padding: '2px 8px', fontSize: T.font.size.xs }}
                    onClick={() => onCancel(cancelSessionId, item.cmdId as string)}
                    title="中断该窗口中的 AI 命令"
                  >
                    中断
                  </button>
                )}
              </div>
              <IntentLine intent={item.intent} fallback={isOperation ? '执行终端操作' : '执行终端命令'} />
              {isOperation ? (
                <div
                  data-testid="ai-feed-op"
                  style={{ display: 'flex', alignItems: 'center', gap: 6, color: T.color.text, fontSize: T.font.size.sm }}
                >
                  <span style={{ width: 5, height: 5, borderRadius: 3, background: T.color.success, flex: '0 0 auto' }} />
                  <span>{item.op ?? '终端操作'}</span>
                </div>
              ) : (
                <code style={{ display: 'block', color: T.color.text, fontFamily: T.font.mono, fontSize: T.font.size.sm, wordBreak: 'break-all' }}>
                  {item.command ?? ''}
                </code>
              )}
              {(hasMetrics || item.lastLine !== undefined) && (
                <div style={{ color: T.color.textDim, fontSize: T.font.size.xs, marginTop: T.space.xs, display: 'flex', gap: T.space.sm, flexWrap: 'wrap' }}>
                  {item.elapsedMs !== undefined && <span data-testid="ai-feed-elapsed">耗时 {formatElapsed(item.elapsedMs)}</span>}
                  {item.lineCount !== undefined && <span data-testid="ai-feed-lines">{item.lineCount} 行输出</span>}
                  {item.lastLine !== undefined && item.lastLine !== '' && (
                    <span data-testid="ai-feed-lastline" style={{ color: T.color.textFaint, fontFamily: T.font.mono, wordBreak: 'break-all' }}>
                      最近：{item.lastLine}
                    </span>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </aside>
  )
}
