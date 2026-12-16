import { useCallback, useEffect, useState } from 'react'
import type { PluginInfo } from '../../../app-main/src/plugins.js'
import { T, buttonBase, iconButton } from '../ui/theme.js'

export interface PluginsPanelProps {
  /** 作为右侧面板时给宽度；作为标签页时不传。 */
  width?: number
  onClose?: () => void
}

/** 插件管理：安装/启停/卸载/重载，原生高亮插件作为示例。 */
export function PluginsPanel({ width, onClose }: PluginsPanelProps): JSX.Element {
  const [plugins, setPlugins] = useState<PluginInfo[]>([])
  const [rulesView, setRulesView] = useState<{ id: string; rules: Array<{ pattern: string; remark?: string }> } | undefined>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()

  const load = useCallback(async (): Promise<void> => {
    try {
      const list = (await window.coterm?.listPlugins?.()) as PluginInfo[] | undefined
      setPlugins(list ?? [])
    } catch (err) {
      setError((err as Error).message)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const act = async (fn: () => Promise<unknown> | undefined): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      await fn()
    } catch (err) {
      setError((err as Error).message.replace(/^Error invoking remote method '[^']+':\s*/, ''))
    } finally {
      setBusy(false)
      await load()
    }
  }

  const statusText = (p: PluginInfo): string => {
    if (!p.enabled) return '已禁用'
    if (p.status === 'ready') return '运行中'
    if (p.status === 'stopped') return '未运行'
    return p.status
  }
  const statusColor = (p: PluginInfo): string => (!p.enabled ? T.color.textFaint : p.status === 'ready' ? T.color.success : T.color.warn)

  return (
    <aside
      data-testid="plugin-panel"
      style={{
        ...(width === undefined ? { flex: 1, minWidth: 0 } : { width, flex: `0 0 ${width}px`, borderLeft: `1px solid ${T.color.border}` }),
        background: T.color.panel,
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: `${T.space.sm}px ${T.space.md}px`, borderBottom: `1px solid ${T.color.border}` }}>
        <strong style={{ fontSize: T.font.size.sm }}>插件管理</strong>
        {onClose !== undefined && (
          <button type="button" style={iconButton} onClick={onClose}>
            关闭
          </button>
        )}
      </div>
      <div style={{ display: 'flex', gap: T.space.xs, padding: T.space.sm }}>
        <button type="button" data-testid="plugin-install" disabled={busy} style={buttonBase} onClick={() => void act(() => window.coterm?.installPlugin?.())}>
          安装插件…
        </button>
        <button type="button" data-testid="plugin-reload" disabled={busy} style={buttonBase} onClick={() => void act(() => window.coterm?.reloadPlugins?.())}>
          重载
        </button>
        <button type="button" style={buttonBase} disabled={busy} onClick={() => void load()}>
          刷新
        </button>
      </div>
      {error !== undefined && <div style={{ color: T.color.danger, fontSize: T.font.size.xs, padding: `0 ${T.space.md}px ${T.space.sm}px` }}>{error}</div>}
      <div style={{ overflow: 'auto', flex: 1, minHeight: 0, padding: `0 ${T.space.md}px ${T.space.md}px` }}>
        {plugins.length === 0 && <div style={{ color: T.color.textFaint, fontSize: T.font.size.sm }}>未发现插件</div>}
        {plugins.map((p) => (
          <div key={p.id} data-testid="plugin-row" style={{ borderBottom: `1px solid ${T.color.border}`, padding: `${T.space.sm}px 0`, fontSize: T.font.size.xs }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
              <strong style={{ color: T.color.text, fontSize: T.font.size.sm }}>{p.name}</strong>
              <span style={{ color: T.color.textFaint }}>
                {p.id}@{p.version}
              </span>
              <span style={{ color: p.builtin ? T.color.accent : T.color.textDim }}>{p.builtin ? '原生' : '第三方'}</span>
              <span style={{ color: statusColor(p) }}>{statusText(p)}</span>
            </div>
            {p.description !== undefined && <div style={{ color: T.color.textDim, marginTop: 2 }}>{p.description}</div>}
            <div style={{ color: T.color.textFaint, marginTop: 2 }}>能力：{p.capabilities.join(', ') || '—'}</div>
            {p.lastError !== undefined && <div style={{ color: T.color.danger, marginTop: 2 }}>错误：{p.lastError}</div>}
            <div style={{ display: 'flex', gap: T.space.xs, marginTop: 4, flexWrap: 'wrap' }}>
              <button
                type="button"
                data-testid={`plugin-toggle-${p.id}`}
                disabled={busy}
                style={buttonBase}
                onClick={() => void act(() => window.coterm?.setPluginEnabled?.(p.id, !p.enabled))}
              >
                {p.enabled ? '禁用' : '启用'}
              </button>
              {p.capabilities.includes('terminal.highlight') && (
                <button
                  type="button"
                  data-testid={`plugin-rules-${p.id}`}
                  style={buttonBase}
                  onClick={() => {
                    void Promise.resolve(window.coterm?.pluginRules?.(p.id)).then((r) => setRulesView({ id: p.id, rules: (r ?? []) as Array<{ pattern: string; remark?: string }> }))
                  }}
                >
                  查看规则
                </button>
              )}
              {!p.builtin && (
                <button
                  type="button"
                  data-testid={`plugin-remove-${p.id}`}
                  disabled={busy}
                  style={buttonBase}
                  onClick={() => {
                    if (window.confirm(`卸载插件「${p.name}」？`)) void act(() => window.coterm?.removePlugin?.(p.id))
                  }}
                >
                  卸载
                </button>
              )}
            </div>
            {rulesView?.id === p.id && (
              <div data-testid="plugin-rules" style={{ marginTop: 6, maxHeight: 180, overflow: 'auto' }}>
                {rulesView.rules.length === 0 && <div style={{ color: T.color.textFaint }}>无规则</div>}
                {rulesView.rules.map((r, i) => (
                  <div key={`${i}-${r.pattern}`} style={{ padding: '2px 0' }}>
                    <code style={{ color: T.color.success, wordBreak: 'break-all' }}>{r.pattern}</code>
                    {r.remark !== undefined && <div style={{ color: T.color.textFaint }}>{r.remark}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
        <div data-testid="plugin-guide" style={{ marginTop: T.space.md, color: T.color.textFaint, fontSize: T.font.size.xs, lineHeight: 1.7 }}>
          <strong style={{ color: T.color.textDim }}>插件开发规则</strong>
          <div>插件是独立子进程，按行 JSON-RPC 通信；`plugin.json` 声明 id/entry/capabilities，`initialize` 返回规则。</div>
          <div>
            原生高亮插件 <code>highlighter-rules</code> 即最小示例；完整说明见 <code>plugins/PLUGIN_GUIDE.md</code>。
          </div>
        </div>
      </div>
    </aside>
  )
}
