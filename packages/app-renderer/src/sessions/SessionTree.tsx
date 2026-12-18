import type { Session } from '../../app-main/src/store/sessions.js'
import { useState } from 'react'
import { T, iconButton } from '../ui/theme.js'

export interface SessionTreeProps {
  sessions: Session[]
  selectedId?: string
  onSelect: (s: Session) => void
  /** 双击 = 连接（有已保存密码则直接连，否则补密码）。 */
  onConnect: (s: Session) => void
  onEdit: (s: Session) => void
  onDelete: (s: Session) => void
  onDuplicate: (s: Session) => void
  /** 分组内拖拽排序：给出该组新的 id 顺序。 */
  onReorder: (orderedIds: string[]) => void
  onCreate: () => void
  onImport: () => void
  onExport: () => void
  hint?: string
  /** 侧栏变窄时隐藏次要信息（协议徽章/操作按钮等），优先保留会话名称。 */
  compact?: boolean
}

/** 会话树：分组折叠；单击选中、双击连接；行内编辑/复制/删除；同组内拖拽排序。 */
export function SessionTree({
  sessions,
  selectedId,
  onSelect,
  onConnect,
  onEdit,
  onDelete,
  onDuplicate,
  onReorder,
  onCreate,
  onImport,
  onExport,
  hint,
  compact = false,
}: SessionTreeProps): JSX.Element {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [drag, setDrag] = useState<{ id: string; group: string } | null>(null)

  const groups = new Map<string, Session[]>()
  for (const s of sessions) {
    const key = s.group === '' ? '未分组' : s.group
    groups.set(key, [...(groups.get(key) ?? []), s])
  }
  const orderOf = (s: Session): number => s.order ?? Number.MAX_SAFE_INTEGER

  const actionBtn: React.CSSProperties = {
    ...iconButton,
    padding: '1px 4px',
    border: 'none',
    borderRadius: 5,
    background: 'transparent',
    color: T.color.textFaint,
    fontSize: 10,
    lineHeight: 1.5,
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: T.space.xs, padding: compact ? '6px 8px' : '8px 10px', borderBottom: `1px solid ${T.color.border}` }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: T.font.size.xs, fontWeight: 600, letterSpacing: 0.4, color: T.color.textDim }}>
          会话
          {!compact && (
            <span style={{ fontSize: 10, fontWeight: 500, color: T.color.textFaint, background: T.color.panelAlt, borderRadius: 999, padding: '0 6px', lineHeight: '16px' }}>
              {sessions.length}
            </span>
          )}
        </span>
        <span style={{ display: 'flex', gap: T.space.xs, alignItems: 'center' }}>
          <button
            type="button"
            data-testid="device-new"
            onClick={onCreate}
            style={{
              ...iconButton,
              padding: compact ? '2px 6px' : '3px 9px',
              border: `1px solid ${T.color.accentBorder}`,
              background: T.color.accentSoft,
              color: T.color.accentText,
              fontWeight: 600,
            }}
          >
            + 新建
          </button>
          {!compact && (
            <>
              <button type="button" data-testid="device-import" onClick={onImport} style={actionBtn}>
                导入
              </button>
              <button type="button" data-testid="device-export" onClick={onExport} style={actionBtn}>
                导出
              </button>
            </>
          )}
        </span>
      </div>
      {hint !== undefined && <div style={{ fontSize: T.font.size.xs, color: T.color.success, padding: `${T.space.xs}px ${T.space.md}px` }}>{hint}</div>}
      <div data-testid="device-tree" style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '6px 0' }}>
        {sessions.length === 0 && (
          <div style={{ fontSize: T.font.size.sm, color: T.color.textFaint, padding: T.space.md, lineHeight: 1.7 }}>
            还没有会话。点「+ 新建」创建，或「导入」会话库。
          </div>
        )}
        {[...groups.entries()]
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([group, unsorted]) => {
            const items = [...unsorted].sort((a, b) => orderOf(a) - orderOf(b))
            return (
              <div key={group} style={{ marginBottom: T.space.sm }}>
                <button
                  type="button"
                  onClick={() => setCollapsed((m) => ({ ...m, [group]: m[group] !== true }))}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: T.space.xs,
                    width: '100%',
                    border: 'none',
                    background: 'transparent',
                    color: T.color.textDim,
                    fontSize: T.font.size.xs,
                    fontWeight: 600,
                    letterSpacing: 0.2,
                    padding: compact ? `4px ${T.space.sm}px` : `6px ${T.space.md}px`,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <span style={{ width: 10, textAlign: 'center', color: T.color.textFaint, fontSize: 9 }}>{collapsed[group] === true ? '▸' : '▾'}</span>
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{group}</span>
                  {!compact && (
                    <span style={{ fontSize: 10, fontWeight: 500, color: T.color.textFaint, minWidth: 18, textAlign: 'right' }}>{items.length}</span>
                  )}
                </button>
                {(collapsed[group] === true ? [] : items).map((s) => (
                  <div
                    key={s.id}
                    data-testid="session-item"
                    data-session-id={s.id}
                    className={`ct-session-item${compact ? ' is-compact' : ''}`}
                    draggable
                    onDragStart={() => setDrag({ id: s.id, group })}
                    onDragEnd={() => setDrag(null)}
                    onDragOver={(e) => {
                      if (drag !== null && drag.group === group) e.preventDefault()
                    }}
                    onDrop={(e) => {
                      e.preventDefault()
                      if (drag === null || drag.group !== group || drag.id === s.id) {
                        setDrag(null)
                        return
                      }
                      const ids = items.map((x) => x.id)
                      const from = ids.indexOf(drag.id)
                      const to = ids.indexOf(s.id)
                      if (from >= 0 && to >= 0) {
                        const next = [...ids]
                        next.splice(from, 1)
                        next.splice(to, 0, drag.id)
                        onReorder(next)
                      }
                      setDrag(null)
                    }}
                    onDoubleClick={() => onConnect(s)}
                    onClick={() => onSelect(s)}
                    title={`${s.protocol} ${s.user}@${s.host}:${s.port} · 已连接 ${s.connectCount} 次 · 双击连接/可拖拽排序`}
                    style={{
                      position: 'relative',
                      display: 'flex',
                      alignItems: 'center',
                      gap: compact ? 6 : T.space.sm,
                      margin: `1px ${compact ? 4 : 6}px`,
                      padding: compact ? `5px 6px` : '6px 8px',
                      fontSize: T.font.size.sm,
                      cursor: 'pointer',
                      borderRadius: T.radius.md,
                      color: selectedId === s.id ? T.color.text : T.color.textDim,
                      background: selectedId === s.id ? T.color.panelAlt : 'transparent',
                      border: `1px solid ${selectedId === s.id ? T.color.borderStrong : 'transparent'}`,
                      boxShadow: selectedId === s.id ? `inset 2px 0 0 ${T.color.accent}` : 'none',
                      opacity: drag !== null && drag.id === s.id ? 0.5 : 1,
                    }}
                  >
                    <span
                      title={s.rememberPassword ? '已保存密码' : '未保存密码'}
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: 4,
                        background: s.rememberPassword ? T.color.success : T.color.textFaint,
                        boxShadow: s.rememberPassword ? `0 0 0 3px ${T.color.successSoft}` : 'none',
                        flex: '0 0 auto',
                      }}
                    />
                    <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: selectedId === s.id ? 600 : 500 }}>
                      {s.name !== '' ? s.name : `${s.host}:${s.port}`}
                    </span>
                    {!compact && (
                      <span
                        style={{ fontSize: 10, letterSpacing: 0.2, padding: '1px 6px', borderRadius: 999, background: T.color.panel, border: `1px solid ${T.color.border}`, color: T.color.textFaint, flex: '0 0 auto', fontFamily: T.font.mono }}
                      >
                        {s.protocol}:{s.port}
                      </span>
                    )}
                    <span className="ct-session-actions">
                      <button
                        type="button"
                        className="ct-row-action"
                        style={actionBtn}
                        onClick={(e) => {
                          e.stopPropagation()
                          onEdit(s)
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        className="ct-row-action"
                        style={actionBtn}
                        onClick={(e) => {
                          e.stopPropagation()
                          onDuplicate(s)
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        复制
                      </button>
                      <button
                        type="button"
                        className="ct-row-action"
                        style={actionBtn}
                        onClick={(e) => {
                          e.stopPropagation()
                          onDelete(s)
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        删除
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            )
          })}
      </div>
    </div>
  )
}
