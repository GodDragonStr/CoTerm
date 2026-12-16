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
}: SessionTreeProps): JSX.Element {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [drag, setDrag] = useState<{ id: string; group: string } | null>(null)

  const groups = new Map<string, Session[]>()
  for (const s of sessions) {
    const key = s.group === '' ? '未分组' : s.group
    groups.set(key, [...(groups.get(key) ?? []), s])
  }
  const orderOf = (s: Session): number => s.order ?? Number.MAX_SAFE_INTEGER

  const actionBtn: React.CSSProperties = { ...iconButton, padding: '0 4px', background: 'transparent', border: 'none', color: T.color.textFaint }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: `${T.space.sm}px ${T.space.md}px`, borderBottom: `1px solid ${T.color.border}` }}>
        <span style={{ fontSize: T.font.size.sm, color: T.color.textDim }}>会话</span>
        <span style={{ display: 'flex', gap: T.space.xs }}>
          <button type="button" data-testid="device-new" onClick={onCreate} style={iconButton}>
            + 新建
          </button>
          <button type="button" data-testid="device-import" onClick={onImport} style={iconButton}>
            导入
          </button>
          <button type="button" data-testid="device-export" onClick={onExport} style={iconButton}>
            导出
          </button>
        </span>
      </div>
      {hint !== undefined && <div style={{ fontSize: T.font.size.xs, color: T.color.success, padding: `${T.space.xs}px ${T.space.md}px` }}>{hint}</div>}
      <div data-testid="device-tree" style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: `${T.space.xs}px 0` }}>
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
              <div key={group} style={{ marginBottom: T.space.md }}>
                <button
                  type="button"
                  onClick={() => setCollapsed((m) => ({ ...m, [group]: m[group] !== true }))}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: T.space.sm,
                    width: '100%',
                    border: 'none',
                    borderTop: `1px solid ${T.color.border}`,
                    background: 'transparent',
                    color: T.color.text,
                    fontSize: T.font.size.md,
                    fontWeight: 600,
                    padding: `${T.space.sm}px ${T.space.md}px`,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <span style={{ width: 12, textAlign: 'center', color: T.color.textFaint }}>{collapsed[group] === true ? '▸' : '▾'}</span>
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{group}</span>
                  <span style={{ fontSize: T.font.size.xs, fontWeight: 500, color: T.color.textFaint, minWidth: 18, textAlign: 'right' }}>{items.length}</span>
                </button>
                {(collapsed[group] === true ? [] : items).map((s) => (
                  <div
                    key={s.id}
                    data-testid="session-item"
                    data-session-id={s.id}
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
                    title={`${s.protocol} ${s.user}@${s.host}:${s.port} · 已连接 ${s.connectCount} 次 · 可拖拽排序`}
                    style={{
                      position: 'relative',
                      display: 'flex',
                      alignItems: 'center',
                      gap: T.space.sm,
                      margin: `1px ${T.space.sm}px`,
                      padding: `${T.space.xs + 2}px ${T.space.sm}px`,
                      fontSize: T.font.size.md,
                      cursor: 'pointer',
                      borderRadius: T.radius.sm,
                      color: T.color.text,
                      background: selectedId === s.id ? T.color.panelAlt : 'transparent',
                      boxShadow: selectedId === s.id ? 'inset 2px 0 0 ' + T.color.accent : 'none',
                      opacity: drag !== null && drag.id === s.id ? 0.5 : 1,
                    }}
                    onMouseEnter={(e) => {
                      if (selectedId !== s.id) e.currentTarget.style.background = 'rgba(255,255,255,0.035)'
                    }}
                    onMouseLeave={(e) => {
                      if (selectedId !== s.id) e.currentTarget.style.background = 'transparent'
                    }}
                  >
                    <span
                      title={s.rememberPassword ? '已保存密码' : '未保存密码'}
                      style={{ width: 6, height: 6, borderRadius: 3, background: s.rememberPassword ? T.color.success : T.color.textFaint, flex: '0 0 auto' }}
                    />
                    <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {s.name !== '' ? s.name : `${s.host}:${s.port}`}
                    </span>
                    <span
                      style={{ fontSize: 10, letterSpacing: 0.5, padding: '1px 6px', borderRadius: 999, border: `1px solid ${T.color.border}`, color: T.color.textDim, flex: '0 0 auto', fontFamily: T.font.mono }}
                    >
                      {s.protocol}:{s.port}
                    </span>
                    <button
                      type="button"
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
                      style={actionBtn}
                      onClick={(e) => {
                        e.stopPropagation()
                        onDelete(s)
                      }}
                      onDoubleClick={(e) => e.stopPropagation()}
                    >
                      删除
                    </button>
                  </div>
                ))}
              </div>
            )
          })}
      </div>
    </div>
  )
}
