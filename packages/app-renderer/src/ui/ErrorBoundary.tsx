import { Component, type ErrorInfo, type ReactNode } from 'react'
import { T, buttonBase, primaryButton } from './theme.js'

interface Props {
  children: ReactNode
  /** 出错时给用户的操作（例如重连）。 */
  onRecover?: () => void
  label?: string
}

interface State {
  error?: Error
}

/**
 * 渲染层错误边界：任何组件抛错都不再白屏，而是显示可读面板 + 恢复操作。
 * 终端类应用最常见的是某个会话渲染异常拖垮整个窗口——必须隔离到 pane 级。
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = {}

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // 保留到控制台便于排查；生产环境可上报
    console.error('[CoTerm] 渲染异常', error, info.componentStack)
  }

  render(): ReactNode {
    const { error } = this.state
    if (error === undefined) return this.props.children
    return (
      <div
        data-testid="error-panel"
        style={{
          display: 'flex',
          flex: 1,
          minHeight: 0,
          alignItems: 'center',
          justifyContent: 'center',
          padding: T.space.xl,
          background: T.color.bg,
        }}
      >
        <div
          style={{
            maxWidth: 560,
            width: '100%',
            background: T.color.panel,
            border: `1px solid ${T.color.border}`,
            borderRadius: T.radius.lg,
            padding: T.space.xl,
            boxShadow: T.shadow.lg,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: T.space.sm, marginBottom: T.space.sm }}>
            <span style={{ width: 10, height: 10, borderRadius: 5, background: T.color.danger }} />
            <strong style={{ fontSize: T.font.size.lg }}>{this.props.label ?? '终端渲染出错'}</strong>
          </div>
          <div style={{ color: T.color.textDim, fontSize: T.font.size.sm, lineHeight: 1.7, marginBottom: T.space.md }}>
            这个面板出现异常，已被隔离，其他会话不受影响。可以尝试恢复；若反复出现，请复制下方信息反馈。
          </div>
          <pre
            style={{
              margin: 0,
              marginBottom: T.space.md,
              padding: T.space.md,
              background: T.color.bg,
              border: `1px solid ${T.color.border}`,
              borderRadius: T.radius.sm,
              color: T.color.danger,
              fontSize: T.font.size.xs,
              maxHeight: 160,
              overflow: 'auto',
              whiteSpace: 'pre-wrap',
            }}
          >
            {error.message}
          </pre>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: T.space.sm }}>
            <button
              type="button"
              style={buttonBase}
              onClick={() => {
                void navigator.clipboard?.writeText(`${error.message}\n${error.stack ?? ''}`)
              }}
            >
              复制诊断信息
            </button>
            <button
              type="button"
              style={primaryButton}
              onClick={() => {
                this.setState({ error: undefined })
                this.props.onRecover?.()
              }}
            >
              恢复
            </button>
          </div>
        </div>
      </div>
    )
  }
}
