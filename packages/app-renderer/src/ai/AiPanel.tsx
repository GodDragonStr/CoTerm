import type { AiActivity, PendingApproval } from '../../../app-main/src/ipc/contract.js'
import { T, buttonBase, iconButton } from '../ui/theme.js'

export interface AiPanelProps {
  approvals: PendingApproval[]
  feed: AiActivity[]
  onResolve: (approvalId: string, decision: 'approve' | 'reject') => void
  onClose: () => void
  /** 面板宽度（可拖拽调整）。 */
  width?: number
}

function timeOf(t: number): string {
  return new Date(t).toTimeString().slice(0, 8)
}

/**
 * AI 活动侧栏（人机共视）：人类在此看到 AI/Agent 下发的每条命令，
 * 并对待审批的危险命令做批准/拒绝。挂起期间命令不会发给设备。
 */
export function AiPanel({ approvals, feed, onResolve, onClose, width = 340 }: AiPanelProps): JSX.Element {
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
          fontSize: T.font.size.sm,
          color: T.color.textDim,
        }}
      >
        <strong>AI 活动</strong>
        <button type="button" style={iconButton} onClick={onClose}>
          关闭
        </button>
      </div>

      <div style={{ overflow: 'auto', flex: 1, minHeight: 0, padding: T.space.md }}>
        {approvals.length > 0 && (
          <div data-testid="ai-approvals" style={{ marginBottom: T.space.md }}>
            <div style={{ color: T.color.warn, fontSize: T.font.size.xs, marginBottom: T.space.xs }}>
              待确认的危险命令（未确认不会发送）
            </div>
            {approvals.map((a) => (
              <div
                key={a.approvalId}
                data-testid={`ai-approval-${a.approvalId}`}
                style={{
                  border: `1px solid ${T.color.warn}`,
                  borderRadius: 6,
                  padding: T.space.sm,
                  marginBottom: T.space.sm,
                  background: '#2a2410',
                }}
              >
                <div style={{ fontFamily: T.font.mono, color: T.color.text, fontSize: T.font.size.sm, wordBreak: 'break-all' }}>
                  {a.command}
                </div>
                <div style={{ color: T.color.textFaint, fontSize: T.font.size.xs, margin: `${T.space.xs}px 0` }}>
                  来自 {a.actor.name ?? 'AI'} · {a.reason}
                </div>
                <div style={{ display: 'flex', gap: T.space.xs }}>
                  <button
                    type="button"
                    data-testid={`ai-approve-${a.approvalId}`}
                    style={buttonBase}
                    onClick={() => onResolve(a.approvalId, 'approve')}
                  >
                    执行
                  </button>
                  <button
                    type="button"
                    data-testid={`ai-reject-${a.approvalId}`}
                    style={buttonBase}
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
        {feed.map((item, i) => (
          <div
            key={`${item.t}-${i}`}
            data-testid="ai-feed-item"
            style={{ padding: `${T.space.xs}px 0`, borderBottom: `1px solid ${T.color.border}`, fontSize: T.font.size.sm }}
          >
            <span style={{ color: T.color.textFaint, marginRight: 8 }}>{timeOf(item.t)}</span>
            <span style={{ color: '#c678dd', marginRight: 8 }}>{item.name ?? 'AI'}</span>
            <code style={{ color: T.color.text, fontFamily: T.font.mono, wordBreak: 'break-all' }}>{item.command}</code>
          </div>
        ))}
      </div>
    </aside>
  )
}
