import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { FileEntry } from '@coterm/transport-ssh'
import { T, buttonBase, iconButton } from '../ui/theme.js'

/** 文件浏览的统一数据接口：会话内 SFTP 与独立 FTP/SFTP 连接都实现它。 */
export interface FileBrowserApi {
  list(dir: string): Promise<FileEntry[]>
  stat(path: string): Promise<FileEntry>
  download(path: string): Promise<{ ok: boolean; localPath?: string }>
  upload(
    dir: string,
    opts?: { localPath?: string; remotePath?: string; overwrite?: boolean; files?: string[] },
  ): Promise<{
    ok: boolean
    remotePath?: string
    needConfirm?: boolean
    localPath?: string
    remotePathSuggestion?: string
    files?: string[]
    conflicts?: string[]
    uploaded?: Array<{ local: string; remote: string }>
  }>
  remove(path: string): Promise<void>
  mkdir(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
}

export interface FileBrowserProps {
  api: FileBrowserApi
  title: string
  /** 主机标识（用户@主机:端口 / 设备名），让用户能确认操作的是哪台机器。 */
  subtitle?: string
  initialDir?: string
  /** 作为右侧面板时给定宽度；作为整页标签时不传。 */
  width?: number
  /** 进度事件的匹配键：会话内 SFTP 为 sessionId，独立连接为 connId。 */
  progressKey?: string
  testId?: string
  onClose?: () => void
}

function childPath(dir: string, name: string): string {
  if (dir === '.' || dir === '') return name
  return dir === '/' ? `/${name}` : `${dir.replace(/\/+$/, '')}/${name}`
}
function parentPath(dir: string): string {
  if (dir === '.' || dir === '' || dir === '/') return dir === '/' ? '/' : '.'
  const trimmed = dir.replace(/\/+$/, '')
  const idx = trimmed.lastIndexOf('/')
  if (idx <= 0) return idx === 0 ? '/' : '.'
  return trimmed.slice(0, idx)
}
function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}
function fmtTime(t: number): string {
  if (!Number.isFinite(t) || t <= 0) return ''
  return new Date(t).toLocaleString('zh-CN', { hour12: false })
}
/** 把底层传输错误转成可读提示（去掉 Electron IPC 前缀，映射常见 SFTP/FTP 错误）。 */
export function friendlyFileError(err: unknown): string {
  const raw = (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '')
  if (/permission denied|EACCES/i.test(raw)) return '权限不足：远端拒绝该操作'
  if (/no such file|ENOENT/i.test(raw)) return '文件或目录不存在'
  if (/not a directory|ENOTDIR/i.test(raw)) return '目标不是目录'
  if (/is a directory|EISDIR/i.test(raw)) return '目标是一个目录，请进入后再操作'
  if (/no space left|ENOSPC/i.test(raw)) return '远端磁盘空间不足'
  if (/ECONNRESET|connection|closed|not connected|socket/i.test(raw)) return '连接已断开，请重新连接后再试'
  if (/already exists|EEXIST/i.test(raw)) return '目标已存在'
  return raw
}

/** 统一文件浏览器：路径跳转、上传/下载、新建目录、重命名、删除、异常提示。 */
export function FileBrowser({ api, title, subtitle, initialDir, width, progressKey, testId, onClose }: FileBrowserProps): JSX.Element {
  const [cwd, setCwd] = useState(initialDir !== undefined && initialDir !== '' ? initialDir : '.')
  const [pathInput, setPathInput] = useState(cwd)
  const [entries, setEntries] = useState<FileEntry[]>([])
  const [sortKey, setSortKey] = useState<'name' | 'time'>('name')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<string | undefined>()
  const [progress, setProgress] = useState<{ path: string; direction: 'upload' | 'download'; transferred: number; total: number } | undefined>()
  const [error, setError] = useState<string | undefined>()
  const [mkdirOpen, setMkdirOpen] = useState(false)
  const [mkdirName, setMkdirName] = useState('')
  const [rename, setRename] = useState<{ path: string; value: string } | undefined>()
  const apiRef = useRef(api)
  apiRef.current = api

  const load = async (dir: string): Promise<void> => {
    const target = dir.trim() === '' ? '.' : dir.trim()
    setLoading(true)
    setError(undefined)
    try {
      const list = await apiRef.current.list(target)
      setEntries(list ?? [])
      setCwd(target)
      setPathInput(target)
    } catch (err) {
      setError(friendlyFileError(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load(initialDir !== undefined && initialDir !== '' ? initialDir : '.')
    // 仅在挂载/初始目录变化时加载；api 用 ref 保持最新
  }, [initialDir])

  useEffect(() => {
    if (progressKey === undefined) return
    const off = window.coterm?.onFileProgress?.((p) => {
      if (p.sessionId === progressKey) setProgress({ path: p.path, direction: p.direction, transferred: p.transferred, total: p.total })
    })
    return () => {
      off?.()
    }
  }, [progressKey])

  const doUpload = async (): Promise<void> => {
    setBusy('上传中…')
    setError(undefined)
    setProgress(undefined)
    try {
      const open = await apiRef.current.upload(cwd)
      if (open.needConfirm === true && open.files !== undefined && open.files.length > 0) {
        const label = open.conflicts !== undefined && open.conflicts.length > 0 ? open.conflicts.join('、') : (open.remotePathSuggestion ?? '')
        if (!window.confirm(`远端已存在以下文件，覆盖？\n${label}`)) return
        const r = await apiRef.current.upload(cwd, { files: open.files, overwrite: true })
        if (r.ok) await load(cwd)
      } else if (open.ok) {
        await load(cwd)
      }
    } catch (err) {
      setError(friendlyFileError(err))
    } finally {
      setBusy(undefined)
      setProgress(undefined)
    }
  }

  const doDownload = async (path: string): Promise<void> => {
    setBusy('下载中…')
    setError(undefined)
    setProgress(undefined)
    try {
      await apiRef.current.download(path)
    } catch (err) {
      setError(friendlyFileError(err))
    } finally {
      setBusy(undefined)
      setProgress(undefined)
    }
  }

  const doDelete = async (e: FileEntry): Promise<void> => {
    const msg = e.type === 'dir' ? `递归删除目录「${e.name}」及其全部内容？` : `删除文件「${e.name}」？`
    if (!window.confirm(msg)) return
    setBusy('删除中…')
    setError(undefined)
    try {
      await apiRef.current.remove(e.path)
      await load(cwd)
    } catch (err) {
      setError(friendlyFileError(err))
    } finally {
      setBusy(undefined)
    }
  }

  const doMkdir = async (): Promise<void> => {
    const name = mkdirName.trim()
    if (name === '') return
    setBusy('创建中…')
    setError(undefined)
    try {
      await apiRef.current.mkdir(childPath(cwd, name))
      setMkdirOpen(false)
      setMkdirName('')
      await load(cwd)
    } catch (err) {
      setError(friendlyFileError(err))
    } finally {
      setBusy(undefined)
    }
  }

  const doRename = async (): Promise<void> => {
    if (rename === undefined) return
    const name = rename.value.trim()
    if (name === '' || name === rename.path.split('/').pop()) {
      setRename(undefined)
      return
    }
    setBusy('重命名中…')
    setError(undefined)
    try {
      await apiRef.current.rename(rename.path, childPath(cwd, name))
      setRename(undefined)
      await load(cwd)
    } catch (err) {
      setError(friendlyFileError(err))
    } finally {
      setBusy(undefined)
    }
  }

  const sorted = useMemo(() => {
    const mul = sortDir === 'asc' ? 1 : -1
    return [...entries].sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
      if (sortKey === 'name') return mul * a.name.localeCompare(b.name)
      return mul * ((a.mtime || 0) - (b.mtime || 0))
    })
  }, [entries, sortKey, sortDir])

  const toggleSort = (key: 'name' | 'time'): void => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else {
      setSortKey(key)
      setSortDir('asc')
    }
  }

  const outerStyle: CSSProperties =
    width === undefined
      ? { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', background: T.color.panel }
      : { width, flex: `0 0 ${width}px`, borderLeft: `1px solid ${T.color.border}`, background: T.color.panel, display: 'flex', flexDirection: 'column', minHeight: 0 }

  return (
    <div data-testid={testId ?? 'file-browser'} style={outerStyle}>
      <div style={{ display: 'flex', alignItems: 'center', gap: T.space.xs, padding: `${T.space.sm}px ${T.space.md}px`, borderBottom: `1px solid ${T.color.border}`, fontSize: T.font.size.sm }}>
        <div style={{ display: 'flex', flexDirection: 'column', marginRight: 'auto', minWidth: 0 }}>
          <strong>{title}</strong>
          {subtitle !== undefined && subtitle !== '' && (
            <span data-testid="file-target" style={{ fontFamily: T.font.mono, fontSize: T.font.size.xs, color: T.color.textDim, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {subtitle}
            </span>
          )}
        </div>
        <button type="button" data-testid="file-up" style={iconButton} disabled={busy !== undefined} onClick={() => void load(parentPath(cwd))}>上级</button>
        <button type="button" data-testid="file-refresh" style={iconButton} disabled={busy !== undefined} onClick={() => void load(cwd)}>刷新</button>
        <button type="button" data-testid="file-upload" style={iconButton} disabled={busy !== undefined} onClick={() => void doUpload()}>上传</button>
        <button type="button" style={iconButton} onClick={() => setMkdirOpen((v) => !v)}>新建</button>
        {onClose !== undefined && <button type="button" style={iconButton} onClick={onClose}>关闭</button>}
      </div>
      <div style={{ display: 'flex', gap: T.space.xs, padding: `2px ${T.space.sm}px`, borderBottom: `1px solid ${T.color.border}` }}>
        <input
          data-testid="file-path"
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void load(pathInput) }}
          placeholder="远端路径，回车跳转"
          style={{ flex: 1, background: T.color.bg, color: T.color.text, border: `1px solid ${T.color.border}`, borderRadius: T.radius.sm, padding: '4px 8px', fontFamily: T.font.mono, fontSize: T.font.size.xs }}
        />
      </div>
      {mkdirOpen && (
        <div style={{ display: 'flex', gap: T.space.xs, padding: T.space.xs }}>
          <input value={mkdirName} onChange={(e) => setMkdirName(e.target.value)} placeholder="新目录名" style={{ flex: 1, background: T.color.bg, color: T.color.text, border: `1px solid ${T.color.border}`, borderRadius: T.radius.sm, padding: '4px 8px', fontSize: T.font.size.sm }} />
          <button type="button" style={buttonBase} onClick={() => void doMkdir()}>创建</button>
        </div>
      )}
      {busy !== undefined && <div style={{ padding: `2px ${T.space.md}px`, fontSize: T.font.size.xs, color: T.color.accent }}>{busy}</div>}
      {progress !== undefined && (
        <div data-testid="file-progress" style={{ padding: `2px ${T.space.md}px`, fontSize: T.font.size.xs, color: T.color.textDim }}>
          <div style={{ height: 4, background: T.color.border, borderRadius: 2, overflow: 'hidden', marginBottom: 2 }}>
            <div style={{ height: '100%', width: `${progress.total > 0 ? Math.min(100, Math.round((progress.transferred / progress.total) * 100)) : 0}%`, background: T.color.accent, transition: 'width 120ms' }} />
          </div>
          {progress.direction === 'upload' ? '上传' : '下载'} {progress.path.split('/').pop() ?? progress.path}
          {progress.total > 0 ? ` ${Math.min(100, Math.round((progress.transferred / progress.total) * 100))}% (${fmtSize(progress.transferred)}/${fmtSize(progress.total)})` : ` ${fmtSize(progress.transferred)}`}
        </div>
      )}
      {error !== undefined && <div data-testid="file-error" style={{ color: T.color.danger, fontSize: T.font.size.xs, padding: `2px ${T.space.md}px` }}>{error}</div>}
      <div style={{ display: 'flex', alignItems: 'center', gap: T.space.xs, padding: `2px ${T.space.sm}px`, borderBottom: `1px solid ${T.color.border}`, fontSize: T.font.size.xs, color: T.color.textDim }}>
        <button type="button" data-testid="file-sort-name" style={{ ...iconButton, padding: '0 6px', background: 'transparent', border: 'none', color: sortKey === 'name' ? T.color.text : T.color.textDim }} onClick={() => toggleSort('name')}>
          名称 {sortKey === 'name' ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}
        </button>
        <button type="button" data-testid="file-sort-time" style={{ ...iconButton, padding: '0 6px', background: 'transparent', border: 'none', color: sortKey === 'time' ? T.color.text : T.color.textDim }} onClick={() => toggleSort('time')}>
          时间 {sortKey === 'time' ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}
        </button>
        <span style={{ marginLeft: 'auto' }}>{sorted.length} 项</span>
      </div>
      <div style={{ overflow: 'auto', flex: 1, minHeight: 0, padding: `${T.space.xs}px 0` }}>
        {loading && <div style={{ padding: T.space.md, fontSize: T.font.size.sm, color: T.color.textFaint }}>加载中…</div>}
        {!loading && sorted.length === 0 && <div style={{ padding: T.space.md, fontSize: T.font.size.sm, color: T.color.textFaint }}>空目录</div>}
        {sorted.map((e) => (
          <div
            key={e.path}
            data-testid="file-row"
            title={e.path}
            onDoubleClick={() => (e.type === 'dir' ? void load(e.path) : void doDownload(e.path))}
            style={{ display: 'flex', alignItems: 'center', gap: T.space.sm, padding: `2px ${T.space.md}px`, cursor: 'pointer', fontSize: T.font.size.sm, color: T.color.text }}
            onMouseEnter={(ev) => { ev.currentTarget.style.background = 'rgba(255,255,255,0.04)' }}
            onMouseLeave={(ev) => { ev.currentTarget.style.background = 'transparent' }}
          >
            <span style={{ width: 14, color: e.type === 'dir' ? T.color.accent : T.color.textFaint }}>{e.type === 'dir' ? '▸' : '·'}</span>
            {rename?.path === e.path ? (
              <input
                autoFocus
                value={rename.value}
                onChange={(ev) => setRename({ path: e.path, value: ev.target.value })}
                onKeyDown={(ev) => { if (ev.key === 'Enter') void doRename(); if (ev.key === 'Escape') setRename(undefined) }}
                onBlur={() => void doRename()}
                style={{ flex: 1, minWidth: 0, background: T.color.bg, color: T.color.text, border: `1px solid ${T.color.accent}`, borderRadius: T.radius.sm, padding: '1px 4px', fontSize: T.font.size.sm }}
              />
            ) : (
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.name}</span>
            )}
            <span style={{ fontFamily: T.font.mono, fontSize: T.font.size.xs, color: T.color.textFaint, flex: '0 0 auto' }}>{e.type === 'dir' ? '' : fmtSize(e.size)}</span>
            <span style={{ fontFamily: T.font.mono, fontSize: T.font.size.xs, color: T.color.textFaint, flex: '0 0 auto', width: 132, textAlign: 'right' }}>{fmtTime(e.mtime)}</span>
            <button type="button" style={{ ...iconButton, padding: '0 4px', background: 'transparent', border: 'none' }} onClick={(ev) => { ev.stopPropagation(); setRename({ path: e.path, value: e.name }) }}>改</button>
            <button type="button" style={{ ...iconButton, padding: '0 4px', background: 'transparent', border: 'none' }} onClick={(ev) => { ev.stopPropagation(); void doDelete(e) }}>删</button>
          </div>
        ))}
      </div>
    </div>
  )
}

/** 绑定独立文件连接（FTP）的适配器。 */
export function connFileApi(connId: string): FileBrowserApi {
  return {
    list: (dir) => window.coterm.fileConnList(connId, dir) as Promise<FileEntry[]>,
    stat: (path) => window.coterm.fileConnStat(connId, path) as Promise<FileEntry>,
    download: (path) => window.coterm.fileConnDownload(connId, path),
    upload: (dir, opts) => window.coterm.fileConnUpload(connId, dir, opts),
    remove: (path) => window.coterm.fileConnDelete(connId, path),
    mkdir: (path) => window.coterm.fileConnMkdir(connId, path),
    rename: (from, to) => window.coterm.fileConnRename(connId, from, to),
  }
}

/** 绑定已连接 SSH 会话的 SFTP 适配器。 */
export function sessionFileApi(sessionId: string): FileBrowserApi {
  return {
    list: (dir) => window.coterm.fileList(sessionId, dir) as Promise<FileEntry[]>,
    stat: (path) => window.coterm.fileStat(sessionId, path) as Promise<FileEntry>,
    download: (path) => window.coterm.fileDownload(sessionId, path),
    upload: (dir, opts) => window.coterm.fileUpload(sessionId, dir, opts),
    remove: (path) => window.coterm.fileDelete(sessionId, path),
    mkdir: (path) => window.coterm.fileMkdir(sessionId, path),
    rename: (from, to) => window.coterm.fileRename(sessionId, from, to),
  }
}

export function useSessionFileApi(sessionId: string): FileBrowserApi {
  return useMemo(() => sessionFileApi(sessionId), [sessionId])
}
