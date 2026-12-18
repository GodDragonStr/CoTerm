import { useCallback, useEffect, useRef, useState } from 'react'
import { closeLeaf, leaves, nextLeafId, setRatio, splitLeaf, splitLeafWithNewAt, type PaneNode } from './panes/tree.js'
import { XtermTerminal } from './panes/XtermTerminal.js'
import { terminalActions } from './panes/terminal-registry.js'
import { Menu } from './ui/Menu.js'
import { PluginsPanel } from './plugins/PluginsPanel.js'
import { initHighlightRules } from './highlight/highlight.js'
import { ShortcutsView } from './settings/ShortcutsView.js'
import { eventMatches } from './settings/shortcuts.js'
import type { DeviceDraft } from './sessions/types.js'
import { SessionTree } from './sessions/SessionTree.js'
import { SessionForm } from './sessions/SessionForm.js'
import type { Session } from '../../app-main/src/store/sessions.js'
import type { SessionContent, SessionSummary } from '@coterm/record'
import { ReplayView } from './sessions/ReplayView.js'
import { Dialog } from './ui/Dialog.js'
import { PromptDialog } from './ui/PromptDialog.js'
import { ErrorBoundary } from './ui/ErrorBoundary.js'
import { ElementPicker } from './ui/ElementPicker.js'
import { AiPanel } from './ai/AiPanel.js'
import { FilePanel } from './files/FilePanel.js'
import { FileBrowser, connFileApi, friendlyFileError } from './files/FileBrowser.js'
import { TrajectoryPanel } from './trajectory/TrajectoryPanel.js'
import { windowIdOf, type AiActivity, type ExternalSessionInfo, type PendingApproval } from '../../app-main/src/ipc/contract.js'
import { T, buttonBase, iconButton, primaryButton } from './ui/theme.js'

type DropZone = 'left' | 'right' | 'top' | 'bottom'
type PaneDropTarget = { paneId: string; zone: DropZone; left: number; top: number; width: number; height: number }

const ZONE_LABEL: Record<DropZone, string> = { left: '左侧', right: '右侧', top: '上方', bottom: '下方' }

/** 用坐标命中当前可见窗格并选最近边缘：不依赖 drag 事件的 target，跨过分隔条/子元素也不丢落点。 */
function resolvePaneDrop(container: HTMLElement, clientX: number, clientY: number): PaneDropTarget | undefined {
  const cr = container.getBoundingClientRect()
  const panes = Array.from(container.querySelectorAll<HTMLElement>('[data-pane-id]')).filter((el) => {
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0
  })
  let best: { paneId: string; rect: DOMRect; dist: number } | undefined
  for (const el of panes) {
    const paneId = el.dataset['paneId']
    if (paneId === undefined) continue
    const r = el.getBoundingClientRect()
    const dx = clientX < r.left ? r.left - clientX : clientX > r.right ? clientX - r.right : 0
    const dy = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0
    const dist = dx * dx + dy * dy
    if (best === undefined || dist < best.dist) best = { paneId, rect: r, dist }
  }
  if (best === undefined) return undefined
  const pr = best.rect
  const x = Math.min(pr.right, Math.max(pr.left, clientX))
  const y = Math.min(pr.bottom, Math.max(pr.top, clientY))
  const edges: Array<[DropZone, number]> = [
    ['left', x - pr.left],
    ['right', pr.right - x],
    ['top', y - pr.top],
    ['bottom', pr.bottom - y],
  ]
  edges.sort((a, b) => a[1] - b[1])
  const zone = edges[0]![0]
  const rect =
    zone === 'left'
      ? { left: pr.left - cr.left, top: pr.top - cr.top, width: pr.width / 2, height: pr.height }
      : zone === 'right'
        ? { left: pr.left - cr.left + pr.width / 2, top: pr.top - cr.top, width: pr.width / 2, height: pr.height }
        : zone === 'top'
          ? { left: pr.left - cr.left, top: pr.top - cr.top, width: pr.width, height: pr.height / 2 }
          : { left: pr.left - cr.left, top: pr.top - cr.top + pr.height / 2, width: pr.width, height: pr.height / 2 }
  return { paneId: best.paneId, zone, ...rect }
}

function resolveTabInsertIndex(bar: HTMLElement, clientX: number, fromTabId?: string | null): { slot: number; left: number } {
  const barRect = bar.getBoundingClientRect()
  const tabs = Array.from(bar.querySelectorAll<HTMLElement>('[data-testid="tab"]')).filter((el) => {
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0
  })
  const fromIdx = fromTabId === undefined || fromTabId === null ? -1 : tabs.findIndex((el) => el.dataset['tabId'] === fromTabId)
  let slot = tabs.length
  for (let i = 0; i < tabs.length; i++) {
    const r = tabs[i]!.getBoundingClientRect()
    // 放宽判定：顺着拖动方向越过 35% 即可交换，逆方向越过 65% 即视为插在其后，避免必须精准对齐边界。
    const threshold = fromIdx < 0 ? 0.5 : i >= fromIdx ? 0.35 : 0.65
    if (clientX < r.left + r.width * threshold) {
      slot = i
      break
    }
  }
  const boundary =
    tabs.length === 0
      ? 0
      : slot < tabs.length
        ? tabs[slot]!.getBoundingClientRect().left
        : tabs[tabs.length - 1]!.getBoundingClientRect().right
  const left = Math.max(0, boundary - barRect.left + bar.scrollLeft)
  return { slot, left }
}

export function App(): JSX.Element {
  // 标签页模型：每个标签一份分屏树（通常单叶=单会话；标签内可分屏）
  const [tabs, setTabs] = useState<Array<{ id: string; title: string; replay?: SessionContent; files?: { connId: string; protocol: 'ftp'; label: string }; plugins?: Record<string, never>; settings?: Record<string, never> }>>([{ id: 't1', title: '会话 1' }])
  const [activeTab, setActiveTab] = useState('t1')
  const [trees, setTrees] = useState<Record<string, PaneNode>>({ t1: { type: 'leaf', id: 'p1' } })
  const [focused, setFocused] = useState('p1')
  const root = trees[activeTab] ?? { type: 'leaf' as const, id: 'p1' }
  const activeTabObj = tabs.find((t) => t.id === activeTab)
  const [sessionOf, setSessionOf] = useState<Record<string, string>>({})
  const [paneError, setPaneError] = useState<Record<string, string>>({})
  const [connecting, setConnecting] = useState<Record<string, boolean>>({})
  const [stale, setStale] = useState<Record<string, boolean>>({})
  const [history, setHistory] = useState<SessionSummary[]>([])
  const [deviceId, setDeviceId] = useState<string | undefined>()
  const [wrap, setWrap] = useState(true)
  const [sessions, setSessions] = useState<Session[]>([])
  const [editing, setEditing] = useState<{ session?: Session } | undefined>()
  /** 目录/导入 使用的应用内输入对话框（替代 Electron 不支持的 window.prompt）。 */
  const [promptKind, setPromptKind] = useState<'dir' | 'import' | undefined>()
  /** 每个 pane 的进行中连接令牌：终端区「取消」置位后，连接返回即断开。 */
  const connectTokensRef = useRef<Record<string, { cancel: boolean }>>({})
  const closeEditor = useCallback(() => setEditing(undefined), [])
  const [secureStorage, setSecureStorage] = useState(true)
  const [build, setBuild] = useState<{ builtAt: string; version: string } | undefined>()
  const [deviceHint, setDeviceHint] = useState<string | undefined>()
  const [sessionsDir, setSessionsDir] = useState<string>('')
  const [lastSessionDir, setLastSessionDir] = useState<Record<string, string>>({})
  const [pasting, setPasting] = useState<Record<string, { sent: number; total: number }>>({})
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | undefined>()
  /** paneId → 自动重连状态（第几次尝试 / 下次尝试时间 / 已放弃）。 */
  const [reconnect, setReconnect] = useState<Record<string, { attempt: number; nextAt?: number; done?: boolean }>>({})
  /** 用户主动断开时不允许自动重连。 */
  const intentionalRef = useRef<Record<string, boolean>>({})
  /** 连接断开（远端掉线）标记：保留终端画面，按回车或按钮重连。 */
  const disconnectedRef = useRef<Record<string, boolean>>({})
  const [diag, setDiag] = useState<{ sessionId: string; hex: string; ascii: string; seq: number; stats: string } | undefined>()
  const [report, setReport] = useState<{ pngPath: string; pdfPath: string } | undefined>()
  const [timeMode, setTimeMode] = useState<'clock' | 'relative'>('clock')
  const [aiOpen, setAiOpen] = useState(false)
  const [approvals, setApprovals] = useState<Record<string, PendingApproval>>({})
  const [aiFeed, setAiFeed] = useState<AiActivity[]>([])
  const [filePanel, setFilePanel] = useState<{ sessionId: string; initialDir?: string; label?: string } | undefined>()
  const [trajOpen, setTrajOpen] = useState(false)
  const focusedRef = useRef(focused)
  focusedRef.current = focused
  /** 每个标签最近聚焦的窗格（切标签回来时恢复分屏焦点）。 */
  const focusedByTabRef = useRef<Record<string, string>>({})
  const activateTabRef = useRef<(tabId: string) => void>(() => {})
  const switchTabRef = useRef<(dir: 1 | -1) => void>(() => {})
  const openSettingsTabRef = useRef<() => void>(() => {})
  const rootRef = useRef(root)
  rootRef.current = root
  const activeTabRef = useRef(activeTab)
  activeTabRef.current = activeTab
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  const treesRef = useRef(trees)
  treesRef.current = trees
  const sessionsRef = useRef(sessions)
  sessionsRef.current = sessions
  const tabSeqRef = useRef(1)
  /** 正在拖拽的标签 id（用于标签拖拽排序）。 */
  const tabDragRef = useRef<string | null>(null)
  /** 正在拖拽的窗格（用于把分屏窗格拖出成独立标签页）。 */
  const paneDragRef = useRef<{ paneId: string; fromTabId: string } | null>(null)
  /** 标签拖拽排序的插入指示线（slot 为插入间隙索引）。 */
  const [tabDropIndicator, setTabDropIndicator] = useState<{ slot: number; left: number } | null>(null)
  /** 拖窗格悬停在标签栏上时的落点提示。 */
  const [paneDropOnTabBar, setPaneDropOnTabBar] = useState(false)
  /** 拖标签到终端区时的分屏落点提示（每标签最多 4 窗格）。 */
  const MAX_PANES = 4
  const [dropTarget, setDropTarget] = useState<
    { paneId: string; zone: 'left' | 'right' | 'top' | 'bottom'; left: number; top: number; width: number; height: number } | undefined
  >()
  const newTabId = (): string => {
    tabSeqRef.current += 1
    return `t${tabSeqRef.current}`
  }
  /** 更新"当前标签"的分屏树。 */
  const setRoot = (updater: PaneNode | ((r: PaneNode) => PaneNode)): void => {
    const id = activeTabRef.current
    setTrees((ts) => {
      const cur = ts[id] ?? { type: 'leaf', id: 'p1' }
      const next = typeof updater === 'function' ? updater(cur) : updater
      return { ...ts, [id]: next }
    })
  }
  /** 每个 pane 最近一次连接成功的时刻（用于识别"刚连上就断"的抖动，避免反复清屏）。 */
  const connectedAtRef = useRef<Record<string, number>>({})
  /** 正在拖动分屏条的状态。 */
  const splitDragRef = useRef<{ path: number[]; dir: 'row' | 'col'; startPos: number; startRatio: number; total: number } | null>(null)
  /** 左右区域宽度（可拖拽调整）与拖拽状态。 */
  const [sidebarW, setSidebarW] = useState(272)
  /** 左侧会话栏吸附隐藏（悬停/点击边缘临时展开；可固定）。 */
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [sidebarHidden, setSidebarHidden] = useState(false)
  const [sidebarPeek, setSidebarPeek] = useState(false)
  const sidebarPeekTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** 纯净窗口模式：隐藏会话栏/标签栏/窗格工具栏/状态栏，最大化终端。 */
  const [zen, setZen] = useState(false)
  const [rightW, setRightW] = useState(360)
  const colDragRef = useRef<{ kind: 'sidebar' | 'right'; startX: number; startW: number } | null>(null)
  // 每 pane 的最近一次连接参数：stale 提示里的"重新连接"要用
  const lastDraftRef = useRef<Record<string, DeviceDraft>>({})
  // 每 pane 的方向键偏好（连接后仍可从表单更新）
  const arrowsRef = useRef<Record<string, boolean>>({})

  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      // 快捷键录制页打开时不拦截按键
      if (document.querySelector('[data-testid="shortcuts-view"]') !== null) return
      const target = e.target as HTMLElement | null
      const inDialog = document.querySelector('[data-testid="device-editor"]') !== null
      const editingField =
        target !== null &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable) &&
        !target.classList.contains('xterm-helper-textarea')
      // 捕获阶段处理并在命中时 stopPropagation：阻止 xterm 把 Alt+[ / Alt+] 等快捷键当终端输入发给设备
      if (eventMatches(e, 'tabPrev') || eventMatches(e, 'tabNext')) {
        if (inDialog || editingField) return
        e.preventDefault()
        e.stopPropagation()
        switchTabRef.current(eventMatches(e, 'tabNext') ? 1 : -1)
        return
      }
      if (eventMatches(e, 'zen')) {
        if (inDialog || editingField) return
        e.preventDefault()
        e.stopPropagation()
        setZen((v) => !v)
        return
      }
      if (eventMatches(e, 'find')) {
        if (inDialog || editingField) return
        e.preventDefault()
        e.stopPropagation()
        terminalActions(focusedRef.current)?.openFind?.()
        return
      }
      if (eventMatches(e, 'clear')) {
        if (inDialog || editingField) return
        e.preventDefault()
        e.stopPropagation()
        terminalActions(focusedRef.current)?.clearScreen?.()
        return
      }
      if (eventMatches(e, 'splitV')) {
        e.preventDefault()
        e.stopPropagation()
        setRoot((r) => splitLeaf(r, focusedRef.current, 'col'))
        return
      }
      if (eventMatches(e, 'splitH')) {
        e.preventDefault()
        e.stopPropagation()
        setRoot((r) => splitLeaf(r, focusedRef.current, 'row'))
        return
      }
      if (eventMatches(e, 'closePane')) {
        e.preventDefault()
        e.stopPropagation()
        const paneId = focusedRef.current
        const sid = sessionOfRef.current[paneId]
        void (async () => {
          if (sid !== undefined) {
            intentionalRef.current[paneId] = true
            await window.coterm?.disconnect(sid)
            setSessionOf((m) => {
              const next = { ...m }
              delete next[paneId]
              return next
            })
            setStale((m) => {
              const next = { ...m }
              delete next[sid]
              return next
            })
          }
          const next = closeLeaf(rootRef.current, paneId)
          if (next === null) closeTab(activeTabRef.current)
          else setRoot(next)
        })()
      }
    }
    // 必须用捕获阶段：xterm 会接管 keydown 并阻止冒泡，冒泡阶段收不到
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const sessionOfRef = useRef(sessionOf)
  sessionOfRef.current = sessionOf

  const activateTab = (tabId: string): void => {
    setDropTarget(undefined)
    setPaneDropOnTabBar(false)
    const prevTabId = activeTabRef.current
    const prevTree = treesRef.current[prevTabId]
    if (prevTree !== undefined) {
      const prevLeaves = leaves(prevTree)
      if (prevLeaves.some((l) => l.id === focusedRef.current)) focusedByTabRef.current[prevTabId] = focusedRef.current
    }
    setActiveTab(tabId)
    activeTabRef.current = tabId
    const tree = treesRef.current[tabId]
    if (tree !== undefined) {
      const list = leaves(tree)
      const saved = focusedByTabRef.current[tabId]
      const chosen = list.find((l) => l.id === saved) ?? list[0]
      if (chosen !== undefined) {
        focusedRef.current = chosen.id
        setFocused(chosen.id)
        // 等新标签的终端挂载后把键盘焦点交给该窗格终端（保留分屏焦点）
        const tryFocus = (tries: number): void => {
          const actions = terminalActions(chosen.id)
          if (actions !== undefined) {
            actions.focus()
            return
          }
          if (tries < 12) setTimeout(() => tryFocus(tries + 1), 25)
        }
        setTimeout(() => tryFocus(0), 0)
      }
    }
  }
  activateTabRef.current = activateTab

  const switchTab = (dir: 1 | -1): void => {
    const list = tabsRef.current
    if (list.length < 2) return
    const idx = list.findIndex((t) => t.id === activeTabRef.current)
    if (idx < 0) return
    const next = list[(idx + dir + list.length) % list.length]
    if (next !== undefined) activateTab(next.id)
  }
  switchTabRef.current = switchTab

  const closeTab = (tabId: string): void => {
    const tabObj = tabsRef.current.find((t) => t.id === tabId)
    if (tabObj?.files !== undefined) void window.coterm?.fileConnClose(tabObj.files.connId)
    const tree = treesRef.current[tabId]
    const paneIds = tree === undefined ? [] : leaves(tree).map((l) => l.id)
    for (const pid of paneIds) {
      const sid = sessionOfRef.current[pid]
      if (sid !== undefined) {
        intentionalRef.current[pid] = true
        void window.coterm?.disconnect(sid)
      }
    }
    if (paneIds.length > 0) {
      setSessionOf((m) => {
        const next = { ...m }
        for (const pid of paneIds) delete next[pid]
        return next
      })
    }
    const remaining = tabsRef.current.filter((t) => t.id !== tabId)
    const nextTrees = { ...treesRef.current }
    delete nextTrees[tabId]
    if (remaining.length === 0) {
      const id = newTabId()
      setTabs([{ id, title: '会话 1' }])
      setTrees({ [id]: { type: 'leaf', id: 'p1' } })
      setActiveTab(id)
      activeTabRef.current = id
      focusedRef.current = 'p1'
      setFocused('p1')
      return
    }
    setTabs(remaining)
    setTrees(nextTrees)
    if (activeTabRef.current === tabId) {
      const idx = tabsRef.current.findIndex((t) => t.id === tabId)
      const pick = remaining[Math.min(Math.max(idx, 0), remaining.length - 1)] ?? remaining[0]
      setActiveTab(pick.id)
      activeTabRef.current = pick.id
      const first = leaves(nextTrees[pick.id] ?? { type: 'leaf', id: 'p1' })[0]
      if (first !== undefined) {
        focusedRef.current = first.id
        setFocused(first.id)
      }
    }
  }

  /** 只关闭一个窗格（分屏时不影响其它窗格）；若是该标签最后一个窗格则关闭标签。 */
  const closePane = (paneId: string): void => {
    const tabId = activeTabRef.current
    const tree = treesRef.current[tabId]
    if (tree === undefined) return
    const sid = sessionOfRef.current[paneId]
    if (sid !== undefined) {
      intentionalRef.current[paneId] = true
      void window.coterm?.disconnect(sid)
      setStale((m) => {
        const next = { ...m }
        delete next[sid]
        return next
      })
    }
    setSessionOf((m) => {
      const next = { ...m }
      delete next[paneId]
      return next
    })
    delete lastDraftRef.current[paneId]
    delete connectedAtRef.current[paneId]
    delete arrowsRef.current[paneId]
    setReconnect((m) => {
      const next = { ...m }
      delete next[paneId]
      return next
    })
    setPaneError((m) => {
      const next = { ...m }
      delete next[paneId]
      return next
    })
    const next = closeLeaf(tree, paneId)
    if (next === null) {
      closeTab(tabId)
      return
    }
    setTrees((ts) => ({ ...ts, [tabId]: next }))
    const first = leaves(next)[0]
    if (first !== undefined) {
      focusedRef.current = first.id
      setFocused(first.id)
    }
  }

  const openReplayTab = (content: SessionContent): void => {    const id = newTabId()
    setTabs((ts) => [...ts, { id, title: content.meta.deviceId, replay: content }])
    setActiveTab(id)
    activeTabRef.current = id
  }

  const openFilesTab = (connId: string, label: string): void => {
    const id = newTabId()
    setTabs((ts) => [...ts, { id, title: label, files: { connId, protocol: 'ftp', label } }])
    setActiveTab(id)
    activeTabRef.current = id
  }

  const openPluginsTab = (): void => {
    const existing = tabsRef.current.find((t) => t.plugins !== undefined)
    if (existing !== undefined) {
      activateTab(existing.id)
      return
    }
    const id = newTabId()
    setTabs((ts) => [...ts, { id, title: '插件', plugins: {} }])
    setActiveTab(id)
    activeTabRef.current = id
  }

  const openSettingsTab = (): void => {
    const existing = tabsRef.current.find((t) => t.settings !== undefined)
    if (existing !== undefined) {
      activateTab(existing.id)
      return
    }
    const id = newTabId()
    setTabs((ts) => [...ts, { id, title: '快捷键设置', settings: {} }])
    setActiveTab(id)
    activeTabRef.current = id
  }
  openSettingsTabRef.current = openSettingsTab

  const refreshHistory = useCallback(async (): Promise<void> => {
    const list = await window.coterm?.listSessions(deviceId)
    if (list !== undefined) setHistory(list)
  }, [deviceId])

  const connect = useCallback(
    async (draft: DeviceDraft, targetPane?: string): Promise<boolean> => {
      const paneId = targetPane ?? focusedRef.current
      setPaneError((m) => ({ ...m, [paneId]: undefined }))
      const api = window.coterm
      if (api === undefined) {
        setPaneError((m) => ({ ...m, [paneId]: '渲染进程未注入 coterm API' }))
        return false
      }
      // 同 pane 重复连接：先断开旧会话，避免设备上越积越多僵尸 VTY
      const oldSid = sessionOfRef.current[paneId]
      if (oldSid !== undefined) {
        intentionalRef.current[paneId] = true
        await api.disconnect(oldSid)
      }
      lastDraftRef.current[paneId] = draft
      arrowsRef.current[paneId] = draft.sendArrows !== false
      // 本次连接的中止令牌：终端区「取消」置位后，连接一返回就断开
      const token = { cancel: false }
      connectTokensRef.current[paneId] = token
      setConnecting((m) => ({ ...m, [paneId]: true }))
      try {
        const { sessionId, sessionDir } = await api.connect({
          ...draft,
          ...(draft.title === undefined || draft.title === '' ? {} : { title: draft.title }),
          cols: 80,
          ...(oldSid === undefined ? {} : { continuedFrom: oldSid }),
        })
        // 用户已在连接过程中点「取消」：放弃该会话，不挂到界面上
        if (token.cancel) {
          await api.disconnect(sessionId)
          return false
        }
        if (sessionDir !== undefined) setLastSessionDir((m) => ({ ...m, [sessionId]: sessionDir }))
        setSessionOf((m) => ({ ...m, [paneId]: sessionId }))
        disconnectedRef.current[paneId] = false
        setReconnect((m) => {
          if (m[paneId] === undefined) return m
          const next = { ...m }
          delete next[paneId]
          return next
        })
        connectedAtRef.current[paneId] = Date.now()
        setDeviceId(draft.deviceId)
        void refreshHistoryFor(draft.deviceId)
        lastDraftRef.current[paneId] = draft
        api.onStale?.(sessionId, (idleMs) => {
          setStale((m) => ({ ...m, [sessionId]: idleMs > 0 }))
        })
        // 断线：不再定时自动重连、不清空终端画面；标记断开，等待用户回车或点「重新连接」
        intentionalRef.current[paneId] = false
        api.onState?.(sessionId, (state) => {
          if (state !== 'closed' && state !== 'error') return
          if (intentionalRef.current[paneId] === true) return
          // 忽略已被替换的旧会话迟到事件
          if (sessionOfRef.current[paneId] !== sessionId) return
          disconnectedRef.current[paneId] = true
          setReconnect((m) => ({ ...m, [paneId]: { attempt: 0, done: true } }))
        })

        return true
      } catch (err) {
        // 已取消：连接报错（如登录期间被中断）也不应再弹错误
        if (token.cancel) return false
        const raw = (err as Error).message.replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '')
        const explained =
          draft.protocol === 'local' || draft.host === ''
            ? undefined
            : await api.explainConnect?.(raw, { host: draft.host, port: draft.port, protocol: draft.protocol })
        setPaneError((m) => ({
          ...m,
          [paneId]:
            explained === undefined
              ? raw
              : `${explained.summary}\n${explained.hint}`,
        }))
        return false
      } finally {
        delete connectTokensRef.current[paneId]
        setConnecting((m) => ({ ...m, [paneId]: false }))
      }
    },
    [],
  )

  /** 中止某个 pane 正在进行的连接（连接返回后会立即断开）。 */
  const cancelConnect = useCallback((paneId: string): void => {
    const t = connectTokensRef.current[paneId]
    if (t !== undefined) t.cancel = true
    setConnecting((m) => ({ ...m, [paneId]: false }))
  }, [])

  const refreshHistoryFor = useCallback(async (dev: string | undefined): Promise<void> => {
    const list = await window.coterm?.listSessions(dev)
    if (list !== undefined) setHistory(list)
  }, [])

  /** 手动/按回车重连：保留当前终端画面（不删 sessionOf、不卸载终端），新会话输出追加显示。 */
  const manualReconnect = useCallback(
    async (paneId: string): Promise<void> => {
      const draft = lastDraftRef.current[paneId]
      if (draft === undefined) return
      disconnectedRef.current[paneId] = false
      const ok = await connect(draft, paneId)
      if (!ok) {
        disconnectedRef.current[paneId] = true
        setReconnect((m) => ({ ...m, [paneId]: { attempt: 0, done: true } }))
      }
    },
    [connect],
  )

  /** 打开会话：每次连接默认新开一个标签（同一会话可多开）；仅当前标签为空时复用。 */
  const openDraft = useCallback(
    (draft: DeviceDraft): void => {
      const name = sessionsRef.current.find((s) => s.id === draft.deviceId)?.name
      const title =
        draft.title !== undefined && draft.title !== ''
          ? draft.title
          : name !== undefined && name !== ''
            ? name
            : draft.protocol === 'local'
              ? '本地终端'
              : `${draft.host}:${draft.port}`
      const activeTreeId = activeTabRef.current
      const activeTree = treesRef.current[activeTreeId]
      const activeInfo = tabsRef.current.find((t) => t.id === activeTreeId)
      if (activeInfo?.replay === undefined && activeTree !== undefined && activeTree.type === 'leaf' && sessionOfRef.current[activeTree.id] === undefined) {
        const leafId = activeTree.id
        setTabs((ts) => ts.map((t) => (t.id === activeTreeId ? { ...t, title } : t)))
        focusedRef.current = leafId
        setFocused(leafId)
        void connect(draft, leafId)
        return
      }
      const id = newTabId()
      const leafId = nextLeafId()
      setTabs((ts) => [...ts, { id, title }])
      setTrees((ts) => ({ ...ts, [id]: { type: 'leaf', id: leafId } }))
      setActiveTab(id)
      activeTabRef.current = id
      focusedRef.current = leafId
      setFocused(leafId)
      void connect(draft, leafId)
    },
    [connect],
  )

  const refreshDevices = useCallback(async (): Promise<void> => {
    const list = await window.coterm?.listDevices()
    if (list !== undefined) setSessions(list as Session[])
  }, [])

  const reorderDevices = useCallback(
    async (ids: string[]): Promise<void> => {
      await window.coterm?.reorderDevices(ids)
      await refreshDevices()
    },
    [refreshDevices],
  )

  const duplicateDevice = useCallback(
    async (s: Session): Promise<void> => {
      await window.coterm?.duplicateDevice(s.id)
      await refreshDevices()
      setDeviceHint(`已复制会话：${s.name !== '' ? s.name : s.host}`)
    },
    [refreshDevices],
  )

  const deviceNameOf = (id: string): string | undefined => sessions.find((x) => x.id === id)?.name

  const replaySession = (sessionId: string): void => {
    void window.coterm?.readSession(sessionId).then((c) => {
      if (c !== undefined) openReplayTab(c)
      else setDeviceHint('该会话仍在进行或记录不存在，暂无法回放')
    })
  }

  const openFiles = (paneId: string, sessionId: string): void => {
    const d = lastDraftRef.current[paneId]
    const dev = sessions.find((s) => s.id === d?.sessionId)
    const dir = dev?.options.sftpDir
    const user = d?.user ?? dev?.user ?? ''
    const host = d?.host ?? dev?.host ?? ''
    const port = d?.port ?? dev?.port ?? ''
    const name = dev?.name ?? ''
    const target = `${user}@${host}:${port}`
    const label = name !== '' ? `${name} · ${target}` : target
    setFilePanel({ sessionId, label, ...(dir === undefined || dir === '' ? {} : { initialDir: dir }) })
  }

  useEffect(() => {
    setFilePanel((fp) => {
      if (fp === undefined) return fp
      return Object.values(sessionOf).includes(fp.sessionId) ? fp : undefined
    })
  }, [sessionOf])

  /** 把某个标签页拖入当前标签的终端区，按落点方位分屏（左/右/上/下）。 */
  const runDiagnose = (sessionId: string): void => {
    void window.coterm?.diagnoseRaw?.(sessionId).then((r) => {
      if (r === undefined) return
      const bytes = r.bytes
      const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(' ')
      const ascii = [...bytes].map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '·')).join('')
      const t = (window as unknown as {
        __cotermTerm?: { rows: number; cols: number; buffer: { active: { length: number; getLine: (i: number) => { translateToString: (x?: boolean) => string } | undefined } } }
      }).__cotermTerm
      let stats = '终端未初始化'
      if (t !== undefined) {
        const a = t.buffer.active
        let nonEmpty = 0
        let first = ''
        for (let i = 0; i < a.length; i++) {
          const text = a.getLine(i)?.translateToString(true) ?? ''
          if (text !== '') {
            nonEmpty += 1
            if (first === '') first = text.slice(0, 60)
          }
        }
        const host = document.querySelector('[data-testid="screen"]') as HTMLElement | null
        const unusual = new Set<string>()
        for (let i = 0; i < a.length; i++) {
          const text = a.getLine(i)?.translateToString(true) ?? ''
          for (const ch of text) {
            const cp = ch.codePointAt(0) ?? 0
            if (cp > 0x7e && unusual.size < 12) unusual.add(`U+${cp.toString(16).toUpperCase().padStart(4, '0')}:${ch}`)
          }
        }
        stats = `rows=${t.rows} cols=${t.cols} bufferLines=${a.length} nonEmpty=${nonEmpty} hostH=${host?.clientHeight ?? -1} 非ASCII=[${[...unusual].join(' ')}] 首行="${first}"`
      }
      setDiag({ sessionId, hex, ascii, seq: r.seq, stats })
    })
  }

  useEffect(() => {
    const off = window.coterm?.onMenuAction?.((action) => {
      if (action === 'zen-toggle') {
        setZen((v) => !v)
        return
      }
      if (action === 'prev-tab') {
        switchTabRef.current(-1)
        return
      }
      if (action === 'next-tab') {
        switchTabRef.current(1)
        return
      }
      if (action === 'find') {
        terminalActions(focusedRef.current)?.openFind?.()
        return
      }
      if (action === 'clear') {
        terminalActions(focusedRef.current)?.clearScreen?.()
        return
      }
      if (action === 'shortcuts') {
        openSettingsTabRef.current()
        return
      }
      if (action === 'new-session') {
        setEditing({})
        return
      }
      const a = terminalActions(focusedRef.current)
      if (action === 'copy') a?.copy()
      else if (action === 'paste') a?.paste()
    })
    return () => {
      off?.()
    }
  }, [])

  const paneTitleOf = (paneId: string): string => {
    const draft = lastDraftRef.current[paneId]
    if (draft === undefined) return '会话'
    if (draft.title !== undefined && draft.title !== '') return draft.title
    const dev = sessionsRef.current.find((s) => s.id === draft.deviceId)
    if (dev !== undefined && dev.name !== '') return dev.name
    return draft.protocol === 'local' ? '本地终端' : `${draft.host}:${draft.port}`
  }

  /** 将分屏中的一个窗格拖出为独立标签页（保留其会话与终端状态）。 */
  const detachPaneToTab = (paneId: string, fromTabId: string, insertAt?: number): void => {
    const fromTree = treesRef.current[fromTabId]
    if (fromTree === undefined || leaves(fromTree).length <= 1) return
    const remaining = closeLeaf(fromTree, paneId)
    if (remaining === null) return
    const id = newTabId()
    const title = paneTitleOf(paneId)
    const tabs2 = [...tabsRef.current]
    const idx = insertAt === undefined ? tabs2.length : Math.max(0, Math.min(tabs2.length, insertAt))
    tabs2.splice(idx, 0, { id, title })
    const trees2: Record<string, PaneNode> = { ...treesRef.current, [fromTabId]: remaining, [id]: { type: 'leaf', id: paneId } }
    const remainingFirst = leaves(remaining)[0]
    if (remainingFirst !== undefined) focusedByTabRef.current[fromTabId] = remainingFirst.id
    focusedByTabRef.current[id] = paneId
    setTabs(tabs2)
    setTrees(trees2)
    setActiveTab(id)
    activeTabRef.current = id
    focusedRef.current = paneId
    setFocused(paneId)
    setPaneDropOnTabBar(false)
    setDropTarget(undefined)
    setTimeout(() => terminalActions(paneId)?.focus(), 30)
  }

  const moveTabIntoSplit = (fromTabId: string, targetPaneId: string, zone: 'left' | 'right' | 'top' | 'bottom'): void => {
    const targetTabId = activeTabRef.current
    if (fromTabId === targetTabId) return
    const fromTab = tabsRef.current.find((t) => t.id === fromTabId)
    const targetTab = tabsRef.current.find((t) => t.id === targetTabId)
    if (fromTab === undefined || targetTab === undefined) return
    if (
      fromTab.replay !== undefined ||
      fromTab.files !== undefined ||
      fromTab.plugins !== undefined ||
      fromTab.settings !== undefined
    )
      return
    if (
      targetTab.replay !== undefined ||
      targetTab.files !== undefined ||
      targetTab.plugins !== undefined ||
      targetTab.settings !== undefined
    )
      return
    const fromTree = treesRef.current[fromTabId]
    const targetTree = treesRef.current[targetTabId]
    if (fromTree === undefined || targetTree === undefined) return
    if (leaves(fromTree).length > 1) {
      setDeviceHint('该标签页包含多个窗格，请拖拽窗格标题将其分离为独立标签页')
      return
    }
    if (leaves(targetTree).length >= MAX_PANES) {
      setDeviceHint(`每个标签最多 ${MAX_PANES} 个窗格，已达上限`)
      return
    }
    const mapping = sessionOfRef.current
    const srcLeaf = leaves(fromTree).find((l) => mapping[l.id] !== undefined)
    if (srcLeaf === undefined) return
    const sid = mapping[srcLeaf.id]
    if (sid === undefined) return
    const dir: 'row' | 'col' = zone === 'left' || zone === 'right' ? 'row' : 'col'
    const side: 'before' | 'after' = zone === 'left' || zone === 'top' ? 'before' : 'after'
    const { tree: newTarget, newId } = splitLeafWithNewAt(targetTree, targetPaneId, dir, side)
    const newFrom = closeLeaf(fromTree, srcLeaf.id)
    const trees2: Record<string, PaneNode> = { ...treesRef.current, [targetTabId]: newTarget }
    if (newFrom === null) delete trees2[fromTabId]
    else trees2[fromTabId] = newFrom
    const tabs2 = newFrom === null ? tabsRef.current.filter((t) => t.id !== fromTabId) : tabsRef.current
    setSessionOf((m) => {
      const next = { ...m }
      delete next[srcLeaf.id]
      next[newId] = sid
      return next
    })
    const draft = lastDraftRef.current[srcLeaf.id]
    if (draft !== undefined) {
      lastDraftRef.current[newId] = draft
      delete lastDraftRef.current[srcLeaf.id]
    }
    if (connectedAtRef.current[srcLeaf.id] !== undefined) {
      connectedAtRef.current[newId] = connectedAtRef.current[srcLeaf.id]
      delete connectedAtRef.current[srcLeaf.id]
    }
    if (arrowsRef.current[srcLeaf.id] !== undefined) {
      arrowsRef.current[newId] = arrowsRef.current[srcLeaf.id]
      delete arrowsRef.current[srcLeaf.id]
    }
    if (disconnectedRef.current[srcLeaf.id] === true) {
      disconnectedRef.current[newId] = true
      delete disconnectedRef.current[srcLeaf.id]
    }
    if (intentionalRef.current[srcLeaf.id] === true) {
      intentionalRef.current[newId] = true
      delete intentionalRef.current[srcLeaf.id]
    }
    setPaneError((m) => {
      if (m[srcLeaf.id] === undefined) return m
      const next = { ...m }
      next[newId] = m[srcLeaf.id]
      delete next[srcLeaf.id]
      return next
    })
    setReconnect((m) => {
      if (m[srcLeaf.id] === undefined) return m
      const next = { ...m }
      next[newId] = m[srcLeaf.id]
      delete next[srcLeaf.id]
      return next
    })
    setTabs(tabs2)
    setTrees(trees2)
    focusedRef.current = newId
    setFocused(newId)
    setDropTarget(undefined)
  }

  useEffect(() => {
    void refreshDevices()
    void window.coterm?.sessionsDir().then((d) => setSessionsDir(d ?? ''))
    void window.coterm?.buildInfo?.().then((b) => setBuild(b))
    void window.coterm?.secureStorage?.().then((v) => setSecureStorage(v)).catch(() => undefined)
  }, [refreshDevices])

  /** 订阅 AI 操作与审批事件（人机共视）。 */
  useEffect(() => {
    const offRequest = window.coterm?.onApprovalRequest((a) => {
      setApprovals((m) => ({ ...m, [a.approvalId]: a }))
      setAiOpen(true)
    })
    const offResolved = window.coterm?.onApprovalResolved((id) => {
      setApprovals((m) => {
        const next = { ...m }
        delete next[id]
        return next
      })
    })
    const offActivity = window.coterm?.onAiActivity((a) => {
      setAiFeed((f) => {
        if (a.cmdId === undefined) return [a, ...f].slice(0, 50)
        const idx = f.findIndex((item) => item.cmdId === a.cmdId)
        if (idx < 0) return [a, ...f].slice(0, 50)
        const next = f.slice()
        next[idx] = { ...next[idx], ...a }
        return next
      })
    })
    void window.coterm?.listApprovals?.().then((list) => {
      if (list === undefined || list.length === 0) return
      const m: Record<string, PendingApproval> = {}
      for (const a of list) m[a.approvalId] = a
      setApprovals(m)
    })
    return () => {
      offRequest?.()
      offResolved?.()
      offActivity?.()
    }
  }, [])

  /** Agent 通过 MCP 新建的会话：立即在 CoTerm 打开终端标签页，供人类实时观察 AI 操作。 */
  useEffect(() => {
    const offExternal = window.coterm?.onExternalSession?.((info: ExternalSessionInfo) => {
      const title = info.title !== '' ? info.title : info.protocol === 'local' ? '本地终端' : `${info.user}@${info.host}:${info.port}`
      const activeTreeId = activeTabRef.current
      const activeTree = treesRef.current[activeTreeId]
      const activeInfo = tabsRef.current.find((t) => t.id === activeTreeId)
      let leafId: string
      const canReuseEmpty =
        tabsRef.current.length === 1 &&
        activeInfo?.replay === undefined &&
        activeInfo?.files === undefined &&
        activeInfo?.plugins === undefined &&
        activeInfo?.settings === undefined &&
        activeTree?.type === 'leaf' &&
        sessionOfRef.current[activeTree.id] === undefined
      if (canReuseEmpty && activeTree !== undefined) {
        leafId = activeTree.id
        setTabs((ts) => ts.map((t) => (t.id === activeTreeId ? { ...t, title } : t)))
      } else {
        const id = newTabId()
        leafId = nextLeafId()
        setTabs((ts) => [...ts, { id, title }])
        setTrees((ts) => ({ ...ts, [id]: { type: 'leaf', id: leafId } }))
        setActiveTab(id)
        activeTabRef.current = id
      }
      focusedRef.current = leafId
      setFocused(leafId)
      setSessionOf((m) => ({ ...m, [leafId]: info.sessionId }))
      setPaneError((m) => {
        if (m[leafId] === undefined) return m
        const next = { ...m }
        delete next[leafId]
        return next
      })
      disconnectedRef.current[leafId] = false
      intentionalRef.current[leafId] = false
      connectedAtRef.current[leafId] = Date.now()
      arrowsRef.current[leafId] = true
      const draft: DeviceDraft = {
        ...(info.deviceId !== undefined && info.deviceId !== ''
          ? { sessionId: info.deviceId, deviceId: info.deviceId }
          : { deviceId: info.protocol === 'local' ? 'local' : info.host }),
        title,
        protocol: info.protocol as DeviceDraft['protocol'],
        host: info.host,
        port: info.port,
        user: info.user,
        password: '',
      }
      lastDraftRef.current[leafId] = draft
      if (info.deviceId !== undefined && info.deviceId !== '') {
        setDeviceId(info.deviceId)
        void refreshHistoryFor(info.deviceId)
      }
      window.coterm?.onStale?.(info.sessionId, (idleMs) => {
        setStale((m) => ({ ...m, [info.sessionId]: idleMs > 0 }))
      })
      window.coterm?.onState?.(info.sessionId, (state) => {
        if (state !== 'closed' && state !== 'error') return
        if (intentionalRef.current[leafId] === true) return
        if (sessionOfRef.current[leafId] !== info.sessionId) return
        disconnectedRef.current[leafId] = true
        setReconnect((m) => ({ ...m, [leafId]: { attempt: 0, done: true } }))
      })
      setTimeout(() => {
        const actions = terminalActions(leafId)
        if (actions !== undefined) actions.focus()
      }, 50)
    })
    return () => {
      offExternal?.()
    }
  }, [refreshHistoryFor])

  const resolveApproval = useCallback((approvalId: string, decision: 'approve' | 'reject'): void => {
    void window.coterm?.resolveApproval(approvalId, decision).then((ok) => {
      if (ok !== true) return
      setApprovals((m) => {
        const next = { ...m }
        delete next[approvalId]
        return next
      })
    })
  }, [])

  const cancelAiCommand = useCallback((sessionId: string, cmdId: string): void => {
    void window.coterm?.cancelCommand?.(sessionId, cmdId)
  }, [])

  function renderNode(node: PaneNode, path: number[], tabId: string): JSX.Element {
    const tabActive = tabId === activeTab
    if (node.type === 'split') {
      const row = node.dir === 'row'
      const style = row ? { display: 'flex', flexDirection: 'row' as const } : { display: 'flex', flexDirection: 'column' as const }
      return (
        <div data-testid="pane-split" style={{ ...style, flex: 1, minWidth: 0, minHeight: 0 }}>
          <div style={{ flex: node.ratio, minWidth: 0, minHeight: 0, display: 'flex', overflow: 'hidden' }}>{renderNode(node.a, [...path, 0], tabId)}</div>
          <div
            data-testid="pane-splitter"
            role="separator"
            aria-orientation={row ? 'vertical' : 'horizontal'}
            onPointerDown={(e) => {
              const container = e.currentTarget.parentElement
              if (container === null) return
              const rect = container.getBoundingClientRect()
              splitDragRef.current = { path, dir: node.dir, startPos: row ? e.clientX : e.clientY, startRatio: node.ratio, total: row ? rect.width : rect.height }
              e.currentTarget.setPointerCapture(e.pointerId)
              e.preventDefault()
            }}
            onPointerMove={(e) => {
              const d = splitDragRef.current
              if (d === null) return
              const delta = (d.dir === 'row' ? e.clientX : e.clientY) - d.startPos
              const ratio = Math.min(0.9, Math.max(0.1, d.startRatio + delta / Math.max(1, d.total)))
              const tree = setRatio(rootRef.current, d.path, ratio)
              rootRef.current = tree
              setRoot(tree)
            }}
            onPointerUp={(e) => {
              splitDragRef.current = null
              try {
                e.currentTarget.releasePointerCapture(e.pointerId)
              } catch {
                // 指针可能已被释放，忽略
              }
            }}
            style={{ flex: '0 0 5px', alignSelf: 'stretch', background: T.color.border, cursor: row ? 'col-resize' : 'row-resize', transition: T.transition }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = T.color.accent
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = T.color.border
            }}
          />
          <div style={{ flex: 1 - node.ratio, minWidth: 0, minHeight: 0, display: 'flex', overflow: 'hidden' }}>{renderNode(node.b, [...path, 1], tabId)}</div>
        </div>
      )
    }
    const sessionId = sessionOf[node.id]
    const canDetachPane = leaves(trees[tabId] ?? { type: 'leaf', id: node.id }).length > 1
    const isFocused = tabActive && focused === node.id
    const isConnecting = connecting[node.id] === true
    const paneErr = paneError[node.id]
    const draftInfo = lastDraftRef.current[node.id]
    const devInfo = sessions.find((s) => s.id === draftInfo?.sessionId)
    const proto = draftInfo?.protocol ?? devInfo?.protocol
    const canFiles = proto === 'ssh' && devInfo?.options.sftp !== false
    const filesWhy =
      proto === 'ssh'
        ? 'SFTP 已在该会话关闭：编辑会话 →「文件传输（SFTP）」勾选启用后重连'
        : `SFTP 需要 SSH 会话；当前协议（${proto ?? '未知'}）不支持文件子系统。若设备提供 FTP，可用 ftp 协议连接。`
    return (
      <div
        data-pane-id={node.id}
        data-focused={isFocused ? '1' : ''}
        onMouseDown={() => setFocused(node.id)}
        style={{ flex: 1, display: 'flex', minWidth: 0, minHeight: 0, outline: isFocused ? '1px solid #2f81f7' : 'none' }}
      >
        {sessionId === undefined ? (
          <div style={{ flex: 1, padding: 16, color: '#7b8794', fontSize: 13, overflow: 'auto' }}>
            {editing !== undefined ? (
              <div style={{ color: T.color.textFaint, padding: T.space.xl }}>请在对话框中完成连接信息…</div>
            ) : sessions.length > 0 ? (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: T.space.sm, color: T.color.textDim }}>
                <div style={{ fontSize: 22, opacity: 0.35, color: T.color.textFaint }}>⌘</div>
                <div style={{ fontSize: T.font.size.lg, color: T.color.text }}>双击左侧会话即可连接</div>
                <div style={{ fontSize: T.font.size.sm, color: T.color.textFaint }}>也可以在会话上点「编辑」修改参数</div>
              </div>
            ) : (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: T.space.md, color: T.color.textDim }}>
                <div style={{ fontSize: 24, opacity: 0.35, color: T.color.textFaint }}>⌨</div>
                <div style={{ fontSize: T.font.size.xl, color: T.color.text }}>还没有任何会话</div>
                <div style={{ fontSize: T.font.size.sm, color: T.color.textFaint }}>支持 SSH 与 Telnet，自动记录行号、时间戳与会话过程</div>
                <button type="button" data-testid="device-new-inline" onClick={() => setEditing({})} style={{ ...primaryButton, marginTop: T.space.sm }}>
                  + 新建会话
                </button>
              </div>
            )}
            {isConnecting && (
              <div style={{ display: 'flex', alignItems: 'center', gap: T.space.sm, marginTop: 8 }}>
                <span style={{ color: '#4ec9b0' }}>连接中…</span>
                <button type="button" data-testid="connect-cancel" onClick={() => cancelConnect(node.id)} style={buttonBase}>
                  取消
                </button>
              </div>
            )}
            {paneErr !== undefined && <div style={{ color: '#e06c75', marginTop: 8 }}>{paneErr}</div>}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
            {!zen && (
            <>
            <div
              style={{
                display: 'flex',
                gap: T.space.xs,
                alignItems: 'center',
                height: 30,
                padding: `0 ${T.space.sm}px`,
                background: T.color.panel,
                borderBottom: `1px solid ${T.color.border}`,
                fontSize: T.font.size.xs,
                color: T.color.textDim,
              }}
            >
              <span
                data-testid="pane-title"
                draggable={canDetachPane}
                title={canDetachPane ? '拖动标题可分离为独立标签页' : undefined}
                onDragStart={(e) => {
                  if (!canDetachPane) {
                    e.preventDefault()
                    return
                  }
                  tabDragRef.current = null
                  paneDragRef.current = { paneId: node.id, fromTabId: tabId }
                  e.dataTransfer.effectAllowed = 'move'
                  try {
                    e.dataTransfer.setData('text/plain', node.id)
                  } catch {
                    // ignore
                  }
                  setDropTarget(undefined)
                }}
                onDragEnd={() => {
                  paneDragRef.current = null
                  setPaneDropOnTabBar(false)
                  setDropTarget(undefined)
                }}
                style={{ flex: '1 1 auto', display: 'flex', alignItems: 'center', gap: T.space.xs, minWidth: 0, cursor: canDetachPane ? 'grab' : 'default' }}
              >
                {canDetachPane && (
                  <span aria-hidden="true" style={{ color: T.color.textFaint, fontSize: 10, letterSpacing: -2, flex: '0 0 auto' }}>
                    ⋮⋮
                  </span>
                )}
                <span style={{ width: 6, height: 6, borderRadius: 3, background: T.color.success, flex: '0 0 auto' }} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {(() => {
                    const draft = lastDraftRef.current[node.id]
                    const name = sessions.find((d) => d.id === draft?.deviceId)?.name
                    if (draft?.protocol === 'local') return name !== undefined && name !== '' ? `${name} · 本地终端` : '本地终端'
                    if (name !== undefined && name !== '') return `${name} · ${draft?.user ?? ''}@${draft?.host ?? ''}:${draft?.port ?? ''}`
                    return `${draft?.protocol ?? ''} ${draft?.user ?? ''}@${draft?.host ?? ''}:${draft?.port ?? ''}`.trim()
                  })()}
                </span>
                <span
                  data-testid="pane-window-id"
                  data-window-id={windowIdOf(sessionId)}
                  title={`窗口标识：${windowIdOf(sessionId)}（同名窗口可用此标识区分）`}
                  style={{
                    flex: '0 0 auto',
                    padding: '0 5px',
                    borderRadius: 999,
                    border: `1px solid ${T.color.border}`,
                    background: T.color.bg,
                    color: T.color.textDim,
                    fontFamily: T.font.mono,
                    fontSize: 10,
                    lineHeight: '16px',
                  }}
                >
                  {windowIdOf(sessionId)}
                </span>
              </span>
              <Menu
                label="视图"
                testId="pane-menu-view"
                items={[
                  {
                    label: `时间戳：${timeMode === 'clock' ? '绝对时钟' : '相对起点'}`,
                    testId: 'time-toggle',
                    checked: timeMode === 'clock',
                    onClick: () => setTimeMode((m) => (m === 'clock' ? 'relative' : 'clock')),
                  },
                  { label: '自动换行', testId: 'wrap-toggle', checked: wrap, onClick: () => setWrap((w) => !w) },
                  {
                    label: '回到最新输出',
                    testId: 'scroll-bottom',
                    onClick: () => (window as unknown as { __cotermScroll?: { scrollToBottom: () => void } }).__cotermScroll?.scrollToBottom(),
                  },
                  { label: '清屏', testId: 'pane-clear-menu', onClick: () => terminalActions(node.id)?.clearScreen?.() },
                  { label: '纯净窗口模式', testId: 'zen-toggle-menu', checked: zen, onClick: () => setZen((v) => !v) },
                  { label: '快捷键设置', testId: 'shortcuts-menu', onClick: openSettingsTab },
                ]}
              />
              <Menu
                label="工具"
                testId="pane-menu-tools"
                items={[
                  { label: '插件管理', testId: 'plugins-toggle', onClick: openPluginsTab },
                  { label: '导出诊断字节', testId: 'pane-diagnose', onClick: () => runDiagnose(sessionId) },
                  { label: '会话保存目录…', testId: 'change-dir', onClick: () => setPromptKind('dir') },
                  {
                    label: '远端文件（SFTP）',
                    testId: canFiles ? 'pane-files' : 'pane-files-disabled',
                    disabled: !canFiles,
                    title: canFiles ? '远端文件（SFTP）' : filesWhy,
                    onClick: () => openFiles(node.id, sessionId),
                  },
                ]}
              />
              <Menu
                label="会话"
                testId="pane-menu-session"
                items={[
                  { label: '重连', testId: 'pane-reconnect', onClick: () => void manualReconnect(node.id) },
                  {
                    label: '断开',
                    testId: 'pane-disconnect',
                    onClick: () => {
                      intentionalRef.current[node.id] = true
                      disconnectedRef.current[node.id] = false
                      setReconnect((m) => {
                        if (m[node.id] === undefined) return m
                        const next = { ...m }
                        delete next[node.id]
                        return next
                      })
                      void (async () => {
                        await window.coterm?.disconnect(sessionId)
                        setSessionOf((m) => {
                          const next = { ...m }
                          delete next[node.id]
                          return next
                        })
                        setStale((m) => {
                          const next = { ...m }
                          delete next[sessionId]
                          return next
                        })
                        void refreshHistory()
                      })()
                    },
                  },
                  {
                    label: '分离为独立标签页',
                    testId: 'pane-detach-menu',
                    disabled: !canDetachPane,
                    title: canDetachPane ? '将当前窗格分离为独立标签页' : '单窗格标签页无需分离',
                    onClick: () => detachPaneToTab(node.id, tabId, tabsRef.current.length),
                  },
                  {
                    label: '关闭窗格',
                    testId: 'pane-close-menu',
                    onClick: () => closePane(node.id),
                  },
                ]}
              />
              <button
                type="button"
                data-testid="pane-clear"
                title="清空当前窗口显示（不向设备发送命令，不断开连接）"
                onClick={() => terminalActions(node.id)?.clearScreen?.()}
                style={{ border: 'none', background: 'transparent', color: T.color.textDim, cursor: 'pointer', fontSize: T.font.size.xs, padding: '0 6px', height: 24, flexShrink: 0 }}
              >
                清屏
              </button>
              <button
                type="button"
                data-testid="pane-close"
                title="关闭该窗格（不影响其他窗格）"
                aria-label="关闭该窗格"
                onClick={() => closePane(node.id)}
                style={{ border: 'none', background: 'transparent', color: T.color.textFaint, cursor: 'pointer', fontSize: 14, lineHeight: 1, padding: '0 4px', flexShrink: 0 }}
              >
                ×
              </button>
            </div>
            <div
              data-testid="session-path"
              style={{
                display: 'flex',
                gap: T.space.sm,
                alignItems: 'center',
                height: 26,
                padding: `0 ${T.space.md}px`,
                background: T.color.gutter,
                borderBottom: `1px solid ${T.color.border}`,
                fontSize: T.font.size.xs,
                color: T.color.textFaint,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
              }}
            >
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                会话保存于：{lastSessionDir[sessionId] ?? sessionsDir}
              </span>
            </div>
            </>
            )}
            {pasting[sessionId] !== undefined && (
              <div data-testid="paste-progress" style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '2px 8px', background: '#2a3a2a', color: '#b5e8b5', fontSize: 12 }}>
                <span style={{ flex: 1 }}>
                  正在粘贴 {pasting[sessionId]?.sent ?? 0}/{pasting[sessionId]?.total ?? 0}
                </span>
                <button type="button" data-testid="paste-cancel" onClick={() => void window.coterm?.cancelPaste(sessionId)}>
                  停止
                </button>
              </div>
            )}
            {reconnect[node.id] !== undefined && (
              <div data-testid="reconnect-banner" style={{ display: 'flex', gap: T.space.sm, alignItems: 'center', background: '#3a2f14', color: T.color.warn, fontSize: T.font.size.sm, padding: `2px ${T.space.sm}px` }}>
                <span style={{ flex: 1 }}>连接已断开。按回车或点「重新连接」重试（保留当前屏幕内容）。</span>
                <button type="button" data-testid="reconnect-btn" onClick={() => void manualReconnect(node.id)} style={{ ...iconButton }}>
                  重新连接
                </button>
              </div>
            )}
            {stale[sessionId] === true && (
              <div data-testid="stale-banner" style={{ display: 'flex', gap: 8, alignItems: 'center', background: '#5c2b29', color: '#ffb4a2', fontSize: 12, padding: '2px 8px' }}>
                <span style={{ flex: 1 }}>疑似断开：长时间没有收到设备数据。</span>
                <button type="button" onClick={() => void manualReconnect(node.id)}>
                  重新连接
                </button>
              </div>
            )}
            <ErrorBoundary onRecover={() => void manualReconnect(node.id)}>
            <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
              <XtermTerminal
                key={node.id}
                sessionId={sessionId}
                paneId={node.id}
                active={tabActive}
                onData={(data) => {
                  if (disconnectedRef.current[node.id] === true) {
                    // 已断开：按回车触发重连（保留屏幕内容），其它按键不发送
                    if (data.includes('\r') || data.includes('\n')) void manualReconnect(node.id)
                    return
                  }
                  window.coterm?.write(sessionId, data)
                }}
                onPasteText={(text) => {
                  void (async () => {
                    await window.coterm?.paste(sessionId, text)
                    setPasting((m) => ({ ...m, [sessionId]: { sent: 0, total: text.length } }))
                    const timer = setInterval(() => {
                      void window.coterm?.pasteProgress?.(sessionId).then((p) => {
                        if (p === undefined) return
                        setPasting((m) => ({ ...m, [sessionId]: p }))
                        if (p.sent >= p.total) {
                          clearInterval(timer)
                          setPasting((m) => {
                            const next = { ...m }
                            delete next[sessionId]
                            return next
                          })
                        }
                      })
                    }, 150)
                  })()
                }}
                onResize={(cols, rows) => void window.coterm?.resize(sessionId, cols, rows)}
              />
            </div>
            </ErrorBoundary>
          </div>
        )}
      </div>
    )
  }

  const connectedCount = Object.keys(sessionOf).length
  const approvalCount = Object.keys(approvals).length
  const runningAiCount = aiFeed.filter((item) => item.status === 'running').length
  const sidebarCompact = sidebarW < 252
  const sidebarTight = sidebarW < 208

  useEffect(() => {
    initHighlightRules()
  }, [])

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100vh',
        background: T.color.bg,
        color: T.color.text,
        fontFamily: T.font.ui,
        fontSize: T.font.size.md,
        overflow: 'hidden',
      }}
    >

      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        {!zen && !sidebarHidden && (
        <div
          data-testid="sidebar-wrap"
          onMouseEnter={() => {
            if (sidebarPeekTimerRef.current !== undefined) {
              clearTimeout(sidebarPeekTimerRef.current)
              sidebarPeekTimerRef.current = undefined
            }
            if (sidebarCollapsed) setSidebarPeek(true)
          }}
          onMouseLeave={() => {
            if (!sidebarCollapsed) return
            if (sidebarPeekTimerRef.current !== undefined) clearTimeout(sidebarPeekTimerRef.current)
            sidebarPeekTimerRef.current = setTimeout(() => {
              sidebarPeekTimerRef.current = undefined
              setSidebarPeek(false)
            }, 400)
          }}
          style={{
            position: 'relative',
            flex: sidebarCollapsed ? '0 0 16px' : `0 0 ${sidebarW}px`,
            width: sidebarCollapsed ? 16 : sidebarW,
            display: 'flex',
            minHeight: 0,
          }}
        >
          {sidebarCollapsed && !sidebarPeek && (
            <button
              type="button"
              data-testid="sidebar-handle"
              title="会话栏已吸附隐藏：移入或点击展开"
              onClick={() => setSidebarPeek(true)}
              style={{
                width: 16,
                flex: '0 0 16px',
                background: T.color.panel,
                border: 'none',
                borderRight: `1px solid ${T.color.border}`,
                color: T.color.textFaint,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 0,
              }}
            >
              <span style={{ writingMode: 'vertical-rl', fontSize: T.font.size.xs, letterSpacing: 2 }}>会话</span>
            </button>
          )}
          {(!sidebarCollapsed || sidebarPeek) && (
        <aside
          data-testid="sidebar"
          style={{
            ...(sidebarCollapsed && sidebarPeek
              ? {
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  bottom: 0,
                  width: Math.max(sidebarW, 280),
                  zIndex: 90,
                  boxShadow: '0 0 24px rgba(0,0,0,0.55)',
                }
              : { width: sidebarW, flex: `0 0 ${sidebarW}px` }),
            display: 'flex',
            flexDirection: 'column',
            minHeight: 0,
            background: T.color.panel,
            borderRight: `1px solid ${T.color.border}`,
          }}
        >
          {sidebarCollapsed && sidebarPeek && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '4px 8px',
                borderBottom: `1px solid ${T.color.border}`,
                fontSize: T.font.size.xs,
                color: T.color.textDim,
              }}
            >
              <span>会话（悬停展开）</span>
              <span style={{ display: 'flex', gap: 4 }}>
                <button
                  type="button"
                  data-testid="sidebar-pin"
                  onClick={() => {
                    if (sidebarPeekTimerRef.current !== undefined) {
                      clearTimeout(sidebarPeekTimerRef.current)
                      sidebarPeekTimerRef.current = undefined
                    }
                    setSidebarCollapsed(false)
                    setSidebarPeek(false)
                  }}
                  style={{ ...iconButton, padding: '0 6px' }}
                >
                  固定
                </button>
                <button
                  type="button"
                  data-testid="sidebar-close"
                  onClick={() => {
                    if (sidebarPeekTimerRef.current !== undefined) {
                      clearTimeout(sidebarPeekTimerRef.current)
                      sidebarPeekTimerRef.current = undefined
                    }
                    setSidebarHidden(true)
                    setSidebarCollapsed(false)
                    setSidebarPeek(false)
                  }}
                  style={{ ...iconButton, padding: '0 6px' }}
                >
                  隐藏
                </button>
              </span>
            </div>
          )}
          {!(sidebarCollapsed && sidebarPeek) && (
            <div
              data-testid="sidebar-header"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                padding: '4px 8px',
                borderBottom: `1px solid ${T.color.border}`,
                fontSize: T.font.size.xs,
                color: T.color.textDim,
              }}
            >
              <span style={{ marginRight: 'auto', fontWeight: 600, letterSpacing: 0.2 }}>{sidebarTight ? '会话' : '会话与历史'}</span>
              <button
                type="button"
                data-testid="sidebar-collapse"
                title="吸附到左侧边缘（悬停/点击展开）"
                onClick={() => {
                  if (sidebarPeekTimerRef.current !== undefined) {
                    clearTimeout(sidebarPeekTimerRef.current)
                    sidebarPeekTimerRef.current = undefined
                  }
                  setSidebarCollapsed(true)
                  setSidebarPeek(false)
                }}
                style={{ ...iconButton, padding: sidebarTight ? '2px 4px' : '3px 8px' }}
              >
                {sidebarTight ? '吸' : '吸附'}
              </button>
              <button
                type="button"
                data-testid="sidebar-close"
                title="完全隐藏会话栏（标签栏 ☰ 可恢复）"
                onClick={() => {
                  if (sidebarPeekTimerRef.current !== undefined) {
                    clearTimeout(sidebarPeekTimerRef.current)
                    sidebarPeekTimerRef.current = undefined
                  }
                  setSidebarHidden(true)
                  setSidebarCollapsed(false)
                  setSidebarPeek(false)
                }}
                style={{ ...iconButton, padding: sidebarTight ? '2px 4px' : '3px 8px' }}
              >
                {sidebarTight ? '隐' : '隐藏'}
              </button>
            </div>
          )}
          <SessionTree
            sessions={sessions}
            selectedId={selectedDeviceId}
            onSelect={(x) => setSelectedDeviceId(x.id)}
            hint={deviceHint}
            onConnect={(x) => {
              if (x.protocol === 'ftp') {
                if (x.rememberPassword && x.password !== undefined && x.password !== '') {
                  void (async () => {
                    try {
                      const { connId } = await window.coterm.fileConnect({ protocol: 'ftp', sessionId: x.id, host: x.host, port: x.port, user: x.user, password: '', secure: x.options.secure === true })
                      openFilesTab(connId, `${x.name !== '' ? `${x.name} · ` : ''}${x.user}@${x.host}:${x.port}`)
                    } catch (err) {
                      setDeviceHint(`FTP 连接失败：${friendlyFileError(err)}`)
                    }
                  })()
                  return
                }
                setEditing({ session: x })
                return
              }
              // 双击：参数与密码都由主进程从会话库取，渲染层不接触明文密码
              // 本地终端无需认证：双击直接打开新标签连接
              if (x.protocol === 'local') {
                openDraft({
                  sessionId: x.id,
                  deviceId: x.id,
                  protocol: 'local',
                  ...(x.name !== '' ? { title: x.name } : {}),
                  host: '',
                  port: 0,
                  user: '',
                  password: '',
                })
                return
              }
              // 只有"记住密码"且确实存了密码时才直连；否则弹表单让用户输入
              if (x.rememberPassword && x.password !== undefined && x.password !== '') {
                openDraft({
                  sessionId: x.id,
                  deviceId: x.id,
                  protocol: x.protocol,
                  ...(x.name !== '' ? { title: x.name } : {}),
                  host: x.host,
                  port: x.port,
                  user: x.user,
                  password: '',
                  ...(x.options.backspace === undefined ? {} : { backspace: x.options.backspace }),
                  ...(x.options.sendArrows === undefined ? {} : { sendArrows: x.options.sendArrows }),
                  charset: x.options.charset,
                  ...(x.options.privateKeyPath === undefined ? {} : { privateKeyPath: x.options.privateKeyPath }),
                })
                return
              }
              setEditing({ session: x })
            }}
            onCreate={() => setEditing({})}
            onEdit={(x) => setEditing({ session: x })}
            onDuplicate={(x) => {
              void duplicateDevice(x)
            }}
            onReorder={(ids) => {
              void reorderDevices(ids)
            }}
            onDelete={(x) => {
              if (!window.confirm(`删除会话「${x.name}」？历史记录不受影响。`)) return
              void window.coterm?.deleteDevice(x.id).then(() => {
                // 正在编辑/选中的就是被删项：一并清理，避免"编辑已删除的会话"
                if (editing?.session?.id === x.id) setEditing(undefined)
                if (selectedDeviceId === x.id) setSelectedDeviceId(undefined)
                void refreshDevices()
              })
            }}
            onImport={() => setPromptKind('import')}
            onExport={() => {
              void (async () => {
                const r = await window.coterm?.exportDevices()
                if (r !== undefined) setDeviceHint(`已导出到：${r.path}`)
              })()
            }}
            compact={sidebarCompact}
          />

          <div
            style={{
              borderTop: `1px solid ${T.color.border}`,
              display: 'flex',
              flexDirection: 'column',
              minHeight: 0,
              flex: 1,
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: T.space.xs,
                padding: sidebarTight ? '6px 8px' : `${T.space.sm}px ${T.space.md}px`,
                borderBottom: `1px solid ${T.color.border}`,
              }}
            >
              <span style={{ fontSize: T.font.size.xs, fontWeight: 600, letterSpacing: 0.3, color: T.color.textDim, whiteSpace: 'nowrap' }}>{sidebarTight ? '历史' : '历史会话'}</span>
              <span style={{ display: 'flex', gap: T.space.xs }}>
                {!sidebarCompact && (
                  <button
                    type="button"
                    style={{ ...iconButton, padding: '2px 7px' }}
                    onClick={() => {
                      void (async () => {
                        const ids = history.map((h) => h.sessionId)
                        if (ids.length === 0) return
                        const r = await window.coterm?.exportReport(ids, `${deviceId ?? '会话'} 历史报告`)
                        if (r !== undefined) setReport(r)
                      })()
                    }}
                  >
                    导出报告
                  </button>
                )}
                <button type="button" data-testid="history-refresh" style={{ ...iconButton, padding: sidebarTight ? '2px 5px' : '3px 8px' }} onClick={() => void refreshHistory()}>
                  {sidebarTight ? '刷' : '刷新'}
                </button>
              </span>
            </div>
            {report !== undefined && (
              <div data-testid="report-result" style={{ fontSize: T.font.size.xs, color: T.color.success, padding: `${T.space.xs}px ${T.space.md}px` }}>
                已导出：{report.pngPath.split('/').pop()} / {report.pdfPath.split('/').pop()}
              </div>
            )}
            <div data-testid="history-list" style={{ overflow: 'auto', flex: 1, minHeight: 0, padding: `${T.space.xs}px 0` }}>
              {history.length === 0 && (
                <div style={{ fontSize: T.font.size.sm, color: T.color.textFaint, padding: `${T.space.sm}px ${T.space.md}px` }}>暂无记录</div>
              )}
              {history.map((h) => (
                <div
                  key={h.sessionId}
                  data-testid="history-item"
                  className={`ct-history-item${sidebarCompact ? ' is-compact' : ''}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    void window.coterm?.readSession(h.sessionId).then((c) => {
                      if (c !== undefined) openReplayTab(c)
                    })
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      void window.coterm?.readSession(h.sessionId).then((c) => {
                        if (c !== undefined) openReplayTab(c)
                      })
                    }
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: sidebarTight ? 6 : T.space.sm,
                    padding: sidebarTight ? `5px ${T.space.sm}px` : sidebarCompact ? `5px ${T.space.sm}px` : `6px ${T.space.md}px`,
                    cursor: 'pointer',
                    fontSize: T.font.size.sm,
                    color: h.status === 'closed' ? T.color.text : T.color.warn,
                    borderLeft: `2px solid transparent`,
                  }}
                >
                  <span
                    title={h.status === 'closed' ? '正常结束' : '异常结束'}
                    style={{ width: 6, height: 6, borderRadius: 3, flex: '0 0 auto', background: h.status === 'closed' ? T.color.success : T.color.warn }}
                  />
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 500 }} title={new Date(h.startedAt).toLocaleString()}>
                    {deviceNameOf(h.deviceId) !== undefined && deviceNameOf(h.deviceId) !== '' ? deviceNameOf(h.deviceId) : `${h.host}:${h.port}`}
                    {!sidebarCompact && (
                      <span style={{ color: T.color.textFaint, fontWeight: 400 }}>
                        {' '}· {h.protocol} · {new Date(h.startedAt).toLocaleString(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })} · {h.counters.lines} 行
                      </span>
                    )}
                  </span>
                  {!sidebarCompact && (
                    <span style={{ flex: '0 0 auto', fontSize: T.font.size.xs, color: h.status === 'closed' ? T.color.success : T.color.warn }}>
                      {h.status === 'closed' ? '正常' : '异常'}
                    </span>
                  )}
                  {!sidebarCompact && (
                    <button
                      type="button"
                      title="删除该会话记录"
                      className="ct-row-action"
                      style={{ ...iconButton, padding: '1px 4px', background: 'transparent', border: 'none', color: T.color.textFaint }}
                      onClick={(e) => {
                        e.stopPropagation()
                        if (!window.confirm('删除这条会话记录？文件将一并删除。')) return
                        void window.coterm?.deleteSession(h.sessionId).then(() => refreshHistory())
                      }}
                    >
                      删
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </aside>
          )}
        </div>
        )}

        {!zen && !sidebarHidden && !sidebarCollapsed && (
        <div
          data-testid="resizer-sidebar"
          role="separator"
          aria-orientation="vertical"
          onPointerDown={(e) => {
            colDragRef.current = { kind: 'sidebar', startX: e.clientX, startW: sidebarW }
            e.currentTarget.setPointerCapture(e.pointerId)
            e.preventDefault()
          }}
          onPointerMove={(e) => {
            const d = colDragRef.current
            if (d === null || d.kind !== 'sidebar') return
            setSidebarW(Math.min(560, Math.max(180, d.startW + (e.clientX - d.startX))))
          }}
          onPointerUp={(e) => {
            colDragRef.current = null
            try {
              e.currentTarget.releasePointerCapture(e.pointerId)
            } catch {
              // ignore
            }
          }}
          className="ct-resizer"
          style={{ flex: '0 0 5px', cursor: 'col-resize', alignSelf: 'stretch', background: T.color.border }}
        />
        )}

        <main style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, overflow: 'hidden' }}>
          {!zen && (
          <div
            data-testid="tab-bar"
            data-pane-drop={paneDropOnTabBar ? '1' : undefined}
            onDragOverCapture={(e) => {
              const tabFrom = tabDragRef.current
              if (tabFrom !== null) {
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                setPaneDropOnTabBar(false)
                const next = resolveTabInsertIndex(e.currentTarget, e.clientX, tabFrom)
                setTabDropIndicator((prev) => (prev !== null && prev.slot === next.slot && prev.left === next.left ? prev : next))
                return
              }
              const drag = paneDragRef.current
              if (drag === null) return
              const fromTree = treesRef.current[drag.fromTabId]
              if (fromTree === undefined || leaves(fromTree).length <= 1) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
              setTabDropIndicator(null)
              if (!paneDropOnTabBar) setPaneDropOnTabBar(true)
            }}
            onDragLeaveCapture={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              const insideByCoord = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
              if (insideByCoord || e.currentTarget.contains(e.relatedTarget as Node | null)) return
              setPaneDropOnTabBar(false)
              setTabDropIndicator(null)
            }}
            onDropCapture={(e) => {
              const tabFrom = tabDragRef.current
              if (tabFrom !== null) {
                e.preventDefault()
                tabDragRef.current = null
                const next = resolveTabInsertIndex(e.currentTarget, e.clientX, tabFrom)
                setTabDropIndicator(null)
                setTabs((ts) => {
                  const fromIdx = ts.findIndex((x) => x.id === tabFrom)
                  const toIdx = ts.findIndex((x) => x.id === next.slot)
                  if (fromIdx < 0) return ts
                  const nextTs = [...ts]
                  const [moved] = nextTs.splice(fromIdx, 1)
                  // next.slot 是按拖拽前的间隙计算的：从前往后移动时移除源标签后索引减一
                  const targetIdx = fromIdx < next.slot ? next.slot - 1 : next.slot
                  if (targetIdx === fromIdx && toIdx >= 0) return ts
                  nextTs.splice(targetIdx, 0, moved!)
                  return nextTs
                })
                return
              }
              const drag = paneDragRef.current
              if (drag === null) return
              e.preventDefault()
              paneDragRef.current = null
              const next = resolveTabInsertIndex(e.currentTarget, e.clientX)
              setTabDropIndicator(null)
              setPaneDropOnTabBar(false)
              detachPaneToTab(drag.paneId, drag.fromTabId, next.slot)
            }}
            style={{
              display: 'flex',
              alignItems: 'stretch',
              height: 34,
              flex: '0 0 auto',
              position: 'relative',
              background: paneDropOnTabBar ? 'rgba(77,159,255,0.08)' : T.color.panel,
              borderBottom: `1px solid ${T.color.border}`,
              boxShadow: paneDropOnTabBar ? `inset 0 0 0 1px ${T.color.accent}` : 'inset 0 0 0 1px transparent',
              overflowX: 'auto',
              overflowY: 'hidden',
            }}
          >
            <button
              type="button"
              data-testid="sidebar-toggle"
              data-sidebar-state={sidebarHidden ? 'hidden' : sidebarCollapsed ? 'rail' : 'open'}
              title={sidebarHidden ? '显示会话栏' : sidebarCollapsed ? '完全隐藏会话栏' : '吸附隐藏会话栏（停靠→细条→隐藏）'}
              className="ct-tab-action"
              onClick={() => {
                if (sidebarPeekTimerRef.current !== undefined) {
                  clearTimeout(sidebarPeekTimerRef.current)
                  sidebarPeekTimerRef.current = undefined
                }
                if (sidebarHidden) {
                  setSidebarHidden(false)
                  setSidebarCollapsed(false)
                  setSidebarPeek(false)
                } else if (!sidebarCollapsed) {
                  setSidebarCollapsed(true)
                  setSidebarPeek(false)
                } else {
                  setSidebarHidden(true)
                  setSidebarCollapsed(false)
                  setSidebarPeek(false)
                }
              }}
              style={{ flex: '0 0 auto', width: 34, border: 'none', borderRight: `1px solid ${T.color.border}`, background: 'transparent', color: T.color.textDim, cursor: 'pointer', fontSize: 14 }}
            >
              ☰
            </button>
            {tabs.map((t) => {
              const on = t.id === activeTab
              const tree = trees[t.id]
              const tabWindowIds =
                tree === undefined
                  ? []
                  : leaves(tree)
                      .map((leafId) => sessionOf[leafId])
                      .filter((sid): sid is string => sid !== undefined && sid !== '')
                      .map(windowIdOf)
              return (
                <div
                  key={t.id}
                  data-testid="tab"
                  data-tab-id={t.id}
                  data-active={on ? '1' : ''}
                  title={
                    tabWindowIds.length === 0
                      ? t.title
                      : `${t.title} · ${tabWindowIds.length === 1 ? tabWindowIds[0] : `${tabWindowIds.length} 个窗口：${tabWindowIds.join(', ')}`}`
                  }
                  draggable
                  onDragStart={(e) => {
                    if ((e.target as HTMLElement | null)?.closest('[data-testid="tab-close"]') !== null) {
                      e.preventDefault()
                      return
                    }
                    tabDragRef.current = t.id
                    paneDragRef.current = null
                    setPaneDropOnTabBar(false)
                    setTabDropIndicator(null)
                    e.dataTransfer.effectAllowed = 'move'
                    try {
                      e.dataTransfer.setData('text/plain', t.id)
                    } catch {
                      // ignore
                    }
                  }}
                  onDragEnd={() => {
                    tabDragRef.current = null
                    setTabDropIndicator(null)
                    setDropTarget(undefined)
                  }}
                  onClick={() => activateTab(t.id)}
                  className={`ct-tab${on ? ' is-active' : ''}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '0 12px',
                    maxWidth: 240,
                    cursor: 'pointer',
                    fontSize: T.font.size.sm,
                    color: on ? T.color.text : T.color.textDim,
                    background: on ? T.color.panelAlt : 'transparent',
                    borderRight: `1px solid ${T.color.border}`,
                    borderTop: on ? `2px solid ${T.color.accent}` : '2px solid transparent',
                    fontWeight: on ? 600 : 400,
                    transition: T.transition,
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{(t.replay !== undefined ? '回放 · ' : '') + (t.files !== undefined ? '文件 · ' : '') + (t.plugins !== undefined ? '插件 · ' : '') + (t.settings !== undefined ? '设置 · ' : '') + t.title}</span>
                  {tabWindowIds.length > 0 && (
                    <span
                      data-testid="tab-window-id"
                      data-window-id={tabWindowIds.length === 1 ? tabWindowIds[0] : undefined}
                      style={{
                        flex: '0 0 auto',
                        fontFamily: T.font.mono,
                        fontSize: 9,
                        lineHeight: '14px',
                        color: T.color.textFaint,
                        border: `1px solid ${T.color.border}`,
                        borderRadius: 999,
                        padding: '0 4px',
                      }}
                    >
                      {tabWindowIds.length === 1 ? tabWindowIds[0] : `${tabWindowIds.length} 窗`}
                    </span>
                  )}
                  <button
                    type="button"
                    data-testid="tab-close"
                    aria-label="关闭标签"
                    className="ct-tab-close"
                    onClick={(e) => {
                      e.stopPropagation()
                      closeTab(t.id)
                    }}
                    style={{ border: 'none', background: 'transparent', color: T.color.textFaint, cursor: 'pointer', fontSize: 14, lineHeight: 1, padding: 2, borderRadius: 5, width: 18, height: 18, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: '0 0 auto' }}
                  >
                    ×
                  </button>
                </div>
              )
            })}
            {tabDropIndicator !== null && (
              <span
                data-testid="tab-drop-indicator"
                style={{
                  position: 'absolute',
                  left: tabDropIndicator.left - 1,
                  top: 4,
                  bottom: 4,
                  width: 3,
                  borderRadius: 2,
                  background: T.color.accent,
                  boxShadow: `0 0 0 1px ${T.color.accentBorder}, 0 0 8px ${T.color.accent}`,
                  pointerEvents: 'none',
                  zIndex: 4,
                }}
              />
            )}
            {paneDropOnTabBar && (
              <span
                data-testid="pane-drop-hint"
                style={{
                  position: 'absolute',
                  right: 10,
                  top: 7,
                  padding: '2px 8px',
                  borderRadius: 5,
                  background: T.color.panelAlt,
                  color: T.color.accent,
                  fontSize: T.font.size.xs,
                  whiteSpace: 'nowrap',
                  pointerEvents: 'none',
                  zIndex: 2,
                }}
              >
                  松开：新建独立标签页
              </span>
            )}
          </div>
          )}
          <div
            data-testid="tab-content"
            style={{ flex: 1, display: 'flex', minWidth: 0, minHeight: 0, overflow: 'hidden', position: 'relative' }}
            onDragOverCapture={(e) => {
              const draggingTabId = tabDragRef.current
              if (draggingTabId !== null) {
                if (draggingTabId === activeTabRef.current) return
                if (
                  activeTabObj === undefined ||
                  activeTabObj.replay !== undefined ||
                  activeTabObj.files !== undefined ||
                  activeTabObj.plugins !== undefined ||
                  activeTabObj.settings !== undefined
                )
                  return
                const fromTree = treesRef.current[draggingTabId]
                if (fromTree === undefined || leaves(fromTree).length > 1) return
                const targetTree = treesRef.current[activeTabRef.current]
                if (targetTree !== undefined && leaves(targetTree).length >= MAX_PANES) {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'none'
                  setDropTarget(undefined)
                  return
                }
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                setTabDropIndicator(null)
                setPaneDropOnTabBar(false)
                const target = resolvePaneDrop(e.currentTarget, e.clientX, e.clientY)
                if (target === undefined) return
                setDropTarget((prev) =>
                  prev !== undefined &&
                  prev.paneId === target.paneId &&
                  prev.zone === target.zone &&
                  prev.left === target.left &&
                  prev.top === target.top &&
                  prev.width === target.width &&
                  prev.height === target.height
                    ? prev
                    : target,
                )
                return
              }
              if (paneDragRef.current === null) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
            }}
            onDragLeaveCapture={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              const insideByCoord = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
              if (insideByCoord || e.currentTarget.contains(e.relatedTarget as Node | null)) return
              setDropTarget(undefined)
            }}
            onDropCapture={(e) => {
              const from = tabDragRef.current
              if (from === null) return
              const target = resolvePaneDrop(e.currentTarget, e.clientX, e.clientY) ?? dropTarget
              tabDragRef.current = null
              setDropTarget(undefined)
              setTabDropIndicator(null)
              setPaneDropOnTabBar(false)
              if (target === undefined) return
              e.preventDefault()
              moveTabIntoSplit(from, target.paneId, target.zone)
            }}
          >
            {tabs.map((t) => {
              const special =
                t.plugins !== undefined || t.settings !== undefined || t.files !== undefined || t.replay !== undefined
              if (special) {
                if (t.id !== activeTab) return null
                return (
                  <div key={t.id} style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
                    {t.plugins !== undefined ? (
                      <PluginsPanel />
                    ) : t.settings !== undefined ? (
                      <ShortcutsView />
                    ) : t.files !== undefined ? (
                      <FileBrowser api={connFileApi(t.files.connId)} title={`文件（${t.files.protocol.toUpperCase()}）`} subtitle={t.files.label} progressKey={t.files.connId} testId="file-tab" />
                    ) : t.replay !== undefined ? (
                      <ReplayView content={t.replay} onClose={() => closeTab(t.id)} />
                    ) : null}
                  </div>
                )
              }
              const visible = t.id === activeTab
              const tree = trees[t.id] ?? { type: 'leaf' as const, id: 'p1' }
              return (
                <div
                  key={t.id}
                  data-testid={`tab-pane-${t.id}`}
                  aria-hidden={!visible}
                  style={{ flex: 1, minWidth: 0, minHeight: 0, display: visible ? 'flex' : 'none', flexDirection: 'column', position: 'relative' }}
                >
                  {renderNode(tree, [], t.id)}
                </div>
              )
            })}
            {dropTarget !== undefined && (
              <div
                data-testid="drop-hint"
                data-zone={dropTarget.zone}
                style={{
                  position: 'absolute',
                  left: dropTarget.left,
                  top: dropTarget.top,
                  width: dropTarget.width,
                  height: dropTarget.height,
                  background: 'rgba(47,129,247,0.22)',
                  border: `2px solid ${T.color.accent}`,
                  borderRadius: T.radius.md,
                  boxShadow: `inset 0 0 0 1px ${T.color.accentBorder}, 0 0 18px rgba(77,159,255,0.22)`,
                  pointerEvents: 'none',
                  zIndex: 10,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: T.color.text,
                  fontSize: T.font.size.sm,
                  fontWeight: 600,
                  letterSpacing: 0.2,
                }}
              >
                松开：{ZONE_LABEL[dropTarget.zone]}分屏
              </div>
            )}
          </div>
        </main>

        {!zen && (diag !== undefined || aiOpen || filePanel !== undefined || trajOpen) && (
          <div
            data-testid="resizer-right"
            role="separator"
            aria-orientation="vertical"
            onPointerDown={(e) => {
              colDragRef.current = { kind: 'right', startX: e.clientX, startW: rightW }
              e.currentTarget.setPointerCapture(e.pointerId)
              e.preventDefault()
            }}
            onPointerMove={(e) => {
              const d = colDragRef.current
              if (d === null || d.kind !== 'right') return
              setRightW(Math.min(640, Math.max(220, d.startW - (e.clientX - d.startX))))
            }}
            onPointerUp={(e) => {
              colDragRef.current = null
              try {
                e.currentTarget.releasePointerCapture(e.pointerId)
              } catch {
                // ignore
              }
            }}
            className="ct-resizer"
            style={{ flex: '0 0 5px', cursor: 'col-resize', alignSelf: 'stretch', background: T.color.border }}
          />
        )}

      {!zen && diag !== undefined && (
        <aside
          data-testid="diag-panel"
          style={{
            width: rightW,
            flex: `0 0 ${rightW}px`,
            borderLeft: `1px solid ${T.color.border}`,
            background: T.color.panel,
            display: 'flex',
            flexDirection: 'column',
            minHeight: 0,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: `${T.space.sm}px ${T.space.md}px`, borderBottom: `1px solid ${T.color.border}` }}>
            <strong style={{ fontSize: T.font.size.sm }}>原始字节（最近 4KB · #{diag.seq}）</strong>
            <span style={{ display: 'flex', gap: T.space.xs }}>
              <button
                type="button"
                style={iconButton}
                onClick={() => void navigator.clipboard?.writeText(diag.hex)}
              >
                复制 HEX
              </button>
              <button type="button" style={iconButton} onClick={() => setDiag(undefined)}>
                关闭
              </button>
            </span>
          </div>
          <div style={{ padding: T.space.md, overflow: 'auto', flex: 1, minHeight: 0, fontSize: 11, fontFamily: T.font.mono, color: T.color.textDim, lineHeight: 1.6 }}>
            <div data-testid="diag-stats" style={{ color: T.color.accent, marginBottom: T.space.sm, wordBreak: 'break-all' }}>
              终端状态：{diag.stats}
            </div>
            <div style={{ color: T.color.textFaint, marginBottom: T.space.sm }}>可读视图（控制字符显示为 ·）：</div>
            <div style={{ wordBreak: 'break-all', whiteSpace: 'pre-wrap', marginBottom: T.space.md, color: T.color.text }}>{diag.ascii}</div>
            <div style={{ color: T.color.textFaint, marginBottom: T.space.sm }}>HEX：</div>
            <div style={{ wordBreak: 'break-all', whiteSpace: 'pre-wrap' }}>{diag.hex}</div>
          </div>
        </aside>
      )}
      {!zen && aiOpen && (
          <AiPanel width={rightW} approvals={Object.values(approvals)} feed={aiFeed} onResolve={resolveApproval} onCancel={cancelAiCommand} onClose={() => setAiOpen(false)} />
        )}
        {!zen && filePanel !== undefined && <FilePanel sessionId={filePanel.sessionId} width={rightW} initialDir={filePanel.initialDir} label={filePanel.label} onClose={() => setFilePanel(undefined)} />}
        {!zen && trajOpen && (
          <TrajectoryPanel
            width={rightW}
            devices={sessions.map((s) => ({ id: s.id, name: s.name !== '' ? s.name : `${s.host}:${s.port}` }))}
            onOpenSession={replaySession}
            onClose={() => setTrajOpen(false)}
          />
        )}
      </div>

      <ElementPicker />
      {!zen && (
      <footer
        data-testid="status-bar"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          height: 28,
          padding: '0 10px',
          background: T.color.panel,
          borderTop: `1px solid ${T.color.border}`,
          fontSize: T.font.size.xs,
          color: T.color.textDim,
          flex: '0 0 auto',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: connectedCount > 0 ? T.color.success : T.color.textFaint, fontWeight: 500 }}>
          <span style={{ width: 6, height: 6, borderRadius: 3, background: connectedCount > 0 ? T.color.success : T.color.textFaint }} />
          {connectedCount > 0 ? `已连接 ${connectedCount} 个会话` : '未连接'}
        </span>
        {deviceId !== undefined && <span style={{ color: T.color.textFaint }}>· {deviceId}</span>}
        <div style={{ flex: 1 }} />
        <span title="当前运行的构建时间（用于确认是否已是最新包）" data-testid="build-info" style={{ color: T.color.textFaint, whiteSpace: 'nowrap' }}>
          构建 {build === undefined || build.builtAt === '' ? '未知' : new Date(build.builtAt).toLocaleString('zh-CN', { hour12: false })}
        </span>
        <span title="会话保存目录" style={{ color: T.color.textFaint, maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>数据：{sessionsDir}</span>
        <button type="button" data-testid="trajectory-toggle" className={`ct-status-btn${trajOpen ? ' is-active' : ''}`} onClick={() => setTrajOpen((v) => !v)} title="使用轨迹（命令/文件/审批）">
          轨迹
        </button>
        <button type="button" data-testid="ai-toggle" className={`ct-status-btn${approvalCount > 0 ? ' is-warn' : runningAiCount > 0 ? ' is-active' : ''}`} onClick={() => setAiOpen((v) => !v)} title="AI 操作与待确认命令">
          AI{runningAiCount > 0 ? ` · ${runningAiCount} 运行中` : ''}{approvalCount > 0 ? ` (${approvalCount})` : ''}
        </button>
        <button type="button" className="ct-status-btn" onClick={openPluginsTab} data-testid="status-rules">
          插件
        </button>
        <button type="button" data-testid="settings-toggle" className="ct-status-btn" onClick={openSettingsTab} title="快捷键设置">
          设置
        </button>
        <button type="button" data-testid="zen-toggle" className="ct-status-btn" onClick={() => setZen(true)} title="纯净窗口模式：隐藏会话栏/标签栏/顶部工具栏/状态栏（Ctrl+Shift+Z）">
          纯净
        </button>
      </footer>
      )}
      {zen && (
        <button
          type="button"
          data-testid="zen-exit"
          onClick={() => setZen(false)}
          title="退出纯净窗口模式（Ctrl+Shift+Z）"
          style={{
            position: 'fixed',
            top: 8,
            right: 12,
            zIndex: 300,
            padding: '4px 10px',
            borderRadius: T.radius.sm,
            border: `1px solid ${T.color.border}`,
            background: 'rgba(20,24,32,0.85)',
            color: T.color.textDim,
            fontSize: T.font.size.xs,
            cursor: 'pointer',
            opacity: 0.75,
          }}
        >
          退出纯净模式
        </button>
      )}

      {editing !== undefined && (
        <Dialog
          testId="device-editor"
          width={620}
          title={editing.session === undefined ? '新建会话' : '编辑会话'}
          subtitle={
            editing.session === undefined
              ? '填写连接信息，保存后可在左侧会话列表直接打开'
              : editing.session.protocol === 'local'
                ? '本地终端'
                : `${editing.session.protocol.toUpperCase()} · ${editing.session.host}:${editing.session.port}`
          }
          onClose={closeEditor}
        >
          <SessionForm
            idPrefix="session"
            secureStorage={secureStorage}
            groups={[...new Set(sessions.map((x) => x.group).filter((g) => g !== ''))]}
            hasSavedPassword={editing.session?.password !== undefined}
            {...(editing.session === undefined
              ? {}
              : {
                  initial: {
                    id: editing.session.id,
                    name: editing.session.name,
                    group: editing.session.group,
                    protocol: editing.session.protocol,
                    host: editing.session.host,
                    port: editing.session.port,
                    user: editing.session.user,
                    rememberPassword: editing.session.rememberPassword,
                    options: editing.session.options,
                  },
                })}
            onSave={async (values, plainPassword) => {
              // 不勾「记住密码」时绝不落盘：plainPassword 传 null（清除已存密码）
              const persistPw = values.rememberPassword ? plainPassword : null
              const r = await window.coterm?.saveDevice({ ...values, plainPassword: persistPw } as never)
              await refreshDevices()
              const warnings = (r as { warnings?: string[] } | undefined)?.warnings ?? []
              setDeviceHint(warnings.length > 0 ? `已保存（注意：${warnings.join('；')}）` : `已保存会话：${values.name === '' ? values.host : values.name}`)
              setEditing(undefined)
            }}
            onConnect={async (values, plainPassword) => {
              const persistPw = values.rememberPassword ? plainPassword : null
              const r = await window.coterm?.saveDevice({ ...values, plainPassword: persistPw } as never)
              const id = (r as { session?: { id?: string } } | undefined)?.session?.id ?? values.id ?? ''
              await refreshDevices()
              if (values.protocol === 'ftp') {
                setEditing(undefined)
                try {
                  const { connId } = await window.coterm.fileConnect({
                    protocol: 'ftp',
                    sessionId: id,
                    host: values.host,
                    port: values.port,
                    user: values.user,
                    password: plainPassword !== null && plainPassword !== '' ? plainPassword : '',
                    secure: values.options.secure === true,
                  })
                  openFilesTab(connId, `${values.name !== '' ? `${values.name} · ` : ''}${values.user}@${values.host}:${values.port}`)
                } catch (err) {
                  setDeviceHint(`FTP 连接失败：${friendlyFileError(err)}`)
                }
                return
              }
              // 立即关闭对话框；连接过程在终端区显示「连接中… + 取消」
              setEditing(undefined)
              openDraft({
                sessionId: id,
                deviceId: id,
                protocol: values.protocol,
                ...(values.name.trim() !== '' ? { title: values.name.trim() } : {}),
                host: values.host,
                port: values.port,
                user: values.user,
                // 本次连接用的密码：未记住也要能连上，直接带上（不依赖落盘）
                password: plainPassword !== null && plainPassword !== '' ? plainPassword : '',
                backspace: values.options.backspace,
                sendArrows: values.options.sendArrows,
                trustHostKey: values.options.trustHostKey,
                allowLegacyAlgorithms: values.options.allowLegacy,
                charset: values.options.charset,
                ...(values.options.privateKeyPath === undefined ? {} : { privateKeyPath: values.options.privateKeyPath }),
                ...(values.passphrase === undefined ? {} : { passphrase: values.passphrase }),
                ...(values.options.localShell === undefined || values.options.localShell === '' ? {} : { shell: values.options.localShell }),
                ...(values.options.localCwd === undefined || values.options.localCwd === '' ? {} : { cwd: values.options.localCwd }),
              })
            }}
            onCancel={closeEditor}
          />
        </Dialog>
      )}

      {promptKind === 'dir' && (
        <PromptDialog
          testId="dir-dialog"
          title="会话保存目录"
          subtitle="留空恢复默认目录"
          label="目录绝对路径"
          defaultValue={sessionsDir}
          placeholder="/home/user/coterm-sessions"
          confirmText="保存"
          onCancel={() => setPromptKind(undefined)}
          onConfirm={async (value) => {
            await window.coterm?.setSessionsDir(value)
            const d = await window.coterm?.sessionsDir()
            setSessionsDir(d ?? value)
            setPromptKind(undefined)
          }}
        />
      )}
      {promptKind === 'import' && (
        <PromptDialog
          testId="import-dialog"
          title="导入会话库"
          subtitle="粘贴导出的 JSON（version 2）"
          multiline
          placeholder='{ "version": 2, "sessions": [ ... ] }'
          confirmText="导入"
          onCancel={() => setPromptKind(undefined)}
          onConfirm={async (value) => {
            if (value.trim() === '') throw new Error('内容为空')
            let r: { imported: number; skipped: number } | undefined
            try {
              r = await window.coterm?.importDevices(value)
            } catch {
              throw new Error('JSON 格式不正确，导入失败')
            }
            await refreshDevices()
            setDeviceHint(`已导入 ${r?.imported ?? 0} 条，跳过 ${r?.skipped ?? 0} 条`)
            setPromptKind(undefined)
          }}
        />
      )}
    </div>
  )
}
