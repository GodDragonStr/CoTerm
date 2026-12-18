import type { Actor, HighlightSpan, TranscriptLine, TransportState } from '@coterm/core/transcript/types'
import type { FileEntry } from '@coterm/transport-ssh'
import type { TrajectoryEvent, TrajectoryQuery, TrajectorySummary } from '../trajectory.js'
import type { ActivityGraph, ActivityIntent, ActivitySwimlane } from '../activity.js'
import type { PluginInfo } from '../plugins.js'
import type { Session, SessionInput } from '../store/sessions.js'
import type { SessionContent, SessionSummary } from '@coterm/record'

/** 终端窗口的稳定短标识（会话名可重复，窗口标识用于精确区分并可直接作为 MCP windowId）。 */
export function windowIdOf(sessionId: string): string {
  return sessionId === '' ? '' : `W-${sessionId.slice(0, 8)}`
}

export interface TerminalWindowInfo {
  sessionId: string
  windowId: string
  title: string
  deviceId?: string
  protocol: 'telnet' | 'ssh' | 'serial' | 'local'
  host: string
  port: number
  user: string
}

/** 独立文件连接（FTP）：连接后打开文件浏览器，不建终端会话。 */
export interface FileConnRequest {
  protocol: 'ftp'
  sessionId?: string
  host: string
  port: number
  user: string
  password: string
  secure?: boolean
}

export interface ConnectRequest {
  deviceId: string
  /** 展示标题（用于窗口标识/活动记录）；缺省按会话名或 user@host:port 生成。 */
  title?: string
  protocol: 'telnet' | 'ssh' | 'serial' | 'local'
  host: string
  port: number
  user: string
  password: string
  cols?: number
  /** 按会话库记录连接：主进程负责取参数与解密密码（优先级最高）。 */
  sessionId?: string
  /** 同一窗格断线重连：上一段会话 id；记录、历史与回放按链合并衔接。 */
  continuedFrom?: string
  /** 指定设备档案 id；不传则按 banner 自动识别。 */
  profileId?: string
  /** SSH 首次连接：是否信任该主机指纹（必须由用户勾选，默认不信任）。 */
  trustHostKey?: boolean
  /** SSH：是否允许老算法（只支持 ssh-rsa/group1-sha1 的设备需要）。 */
  allowLegacyAlgorithms?: boolean
  /** 退格键发送方式：默认 bs（0x08，路由器常用），可选 del（0x7f）。 */
  backspace?: 'bs' | 'del'
  /** 设备语义模式下是否透传方向键（默认 true）。 */
  sendArrows?: boolean
  /** 会话字符集：默认 utf-8；老设备中文可设 gbk/big5。 */
  charset?: 'utf-8' | 'gbk' | 'big5'
  /** SSH 私钥文件路径（主进程读取；优先于密码）。 */
  privateKeyPath?: string
  /** SSH 私钥口令（仅本次连接使用，不落盘）。 */
  passphrase?: string
  /** 本地终端：shell 可执行文件（空=自动选择）。 */
  shell?: string
  /** 本地终端：工作目录（空=用户主目录）。 */
  cwd?: string
}

/** 待人工确认的危险命令（AI/Agent 下发时挂起）。 */
export interface PendingApproval {
  approvalId: string
  sessionId: string
  windowId?: string
  windowTitle?: string
  command: string
  actor: Actor
  reason: string
  expiresAt: number
}

/** AI/Agent 操作活动（终端 UI 展示用）。 */
export interface AiActivity {
  /** 缺省 command；operation 表示打开/连接/断开等非命令操作。 */
  kind?: 'command' | 'operation'
  sessionId?: string
  windowId?: string
  windowTitle?: string
  command?: string
  /** 非命令操作的简短动作名（如“打开会话”）。 */
  op?: string
  /** Agent 本次操作意图（简短精炼）。 */
  intent?: string
  cmdId?: string
  name?: string
  status?: 'running' | 'ok' | 'timeout' | 'cancelled' | 'error'
  elapsedMs?: number
  lineCount?: number
  lastLine?: string
  t: number
}

/** Agent 在主进程创建的会话：通知渲染层打开实时可见的终端标签页。 */
export interface ExternalSessionInfo {
  sessionId: string
  windowId?: string
  profileId: string
  title: string
  /** 已保存会话库记录 id（仅当会话来自已保存设备时存在）。 */
  deviceId?: string
  protocol: 'telnet' | 'ssh' | 'serial' | 'local'
  host: string
  port: number
  user: string
  source: 'agent'
}

/** 渲染进程可用的全部能力（preload 通过 contextBridge 暴露为 `window.coterm`）。 */
export interface CotermApi {
  connect(req: ConnectRequest): Promise<{ sessionId: string; profileId: string; sessionDir?: string }>
  write(sessionId: string, data: string): void
  resize(sessionId: string, cols: number, rows: number): Promise<void>
  /** 渲染层背压：消费不过来时暂停/恢复远端数据读取（不丢字节）。 */
  setSessionPaused?(sessionId: string, paused: boolean): void
  disconnect(sessionId: string): Promise<void>
  onData(sessionId: string, cb: (chunk: Uint8Array, seq: number) => void): () => void
  onLines(sessionId: string, cb: (lines: TranscriptLine[]) => void): () => void
  /** 当前未完成的输入行（实时回显 + 高亮 spans）。 */
  onPartial(sessionId: string, cb: (text: string, spans: HighlightSpan[]) => void): () => void
  /** 疑似断开（idleMs > 0）/ 已恢复（idleMs === 0）。 */
  onStale(sessionId: string, cb: (idleMs: number) => void): () => void
  /** 某台设备的历史会话（按开始时间倒序）。 */
  listSessions(deviceId?: string): Promise<SessionSummary[]>
  /** 读回某个历史会话（回放用）。 */
  readSession(sessionId: string): Promise<SessionContent | undefined>
  /** TCP 连通性探测（连接前的预检，不产生登录记录）。 */
  probe(host: string, port: number): Promise<{ ok: true; ms: number } | { ok: false; reason: string; message: string }>
  /** 并发探测常见端口（22/23/31018/2323），用于"该用哪个协议和端口"。 */
  diagnose(host: string, currentPort?: number): Promise<Array<{ port: number; ok: boolean; service?: 'ssh' | 'telnet' | 'unknown'; current?: boolean; message?: string }>>
  /** 把连接错误翻译成用户可读结论与建议。 */
  explainConnect(
    error: string,
    target: { host: string; port: number; protocol: string },
  ): Promise<{ kind: string; summary: string; hint: string }>
  /** 会话库（分组设备 + 记忆）。 */
  listDevices(): Promise<Session[]>
  saveDevice(input: SessionInput): Promise<{ session: Session; warnings: string[] }>
  deleteDevice(id: string): Promise<boolean>
  /** 分组内会话拖拽排序（按传入顺序）。 */
  reorderDevices(orderedIds: string[]): Promise<void>
  /** 复制会话。 */
  duplicateDevice(id: string): Promise<Session | undefined>
  importDevices(json: string): Promise<{ imported: number; skipped: number }>
  exportDevices(): Promise<{ path: string; json: string }>
  /** 会话保存目录：可查、可改。 */
  sessionsDir(): Promise<string>
  setSessionsDir(dir: string): Promise<void>
  sessionDir(sessionId: string): Promise<string | undefined>
  /** 大段粘贴（分块 + 可中断）。 */
  paste(sessionId: string, text: string): Promise<void>
  cancelPaste(sessionId: string): Promise<void>
  pasteProgress(sessionId: string): Promise<{ sent: number; total: number } | undefined>
  /** 当前高亮规则（插件规则文件的只读视图）。 */
  listRules(): Promise<Array<{ pattern: string; remark?: string }>>
  /** 高亮规则原始形态（渲染层本地编译，实时+回放共用）。 */
  highlightRules?(): Promise<
    Array<{ pattern: string; flags?: string; style: { fg?: string; bg?: string; bold?: boolean; underline?: boolean }; kinds?: string[]; remark?: string }>
  >
  /** 插件安装/启停/重载后通知渲染层刷新规则。 */
  onPluginsChanged?(cb: () => void): () => void
  /** 同步自定义快捷键到应用菜单（无效/不可用的组合键会移除对应菜单加速键）。 */
  setShortcuts?(map: Record<string, string>): Promise<void>
  /** 插件管理：列表/规则/安装/卸载/启停/重载。 */
  listPlugins?(): Promise<PluginInfo[]>
  pluginRules?(id: string): Promise<Array<{ pattern: string; remark?: string }>>
  installPlugin?(): Promise<PluginInfo | undefined>
  removePlugin?(id: string): Promise<void>
  setPluginEnabled?(id: string, enabled: boolean): Promise<void>
  reloadPlugins?(): Promise<void>
  /** 删除一条历史会话记录（含文件）。 */
  deleteSession(sessionId: string): Promise<boolean>
  /** 构建信息（用于确认"当前运行的到底是哪个构建"）。 */
  buildInfo(): Promise<{ builtAt: string; version: string }>
  /** 系统密钥环是否可用（决定密码保存方式提示）。 */
  secureStorage?(): Promise<boolean>
  /** 最近 4KB 原始字节（诊断用，用于定位设备回显异常）。 */
  diagnoseRaw(sessionId: string): Promise<{ bytes: Uint8Array; seq: number }>
  /** 订阅前已收到的原始字节（banner/MOTD），供 VT 解释器完整重放。 */
  replayRaw(sessionId: string): Promise<{ data: Uint8Array; seq: number }>
  /** 订阅前已发生的行（登录 banner 等），一次性取回。 */
  replayLines(sessionId: string): Promise<TranscriptLine[]>
  /** 断开全部会话（应用退出前收尾，保证记录标记为正常关闭）。 */
  disconnectAll(): Promise<void>
  /** 导出报告：把若干会话渲染成 PNG + PDF。 */
  exportReport(sessionIds: string[], title: string): Promise<{ pngPath: string; pdfPath: string }>
  onState(sessionId: string, cb: (s: TransportState) => void): () => void
  /** 待审批的危险命令列表（AI 下发）。 */
  listApprovals(): Promise<PendingApproval[]>
  /** 对待审批命令做批准/拒绝。 */
  resolveApproval(approvalId: string, decision: 'approve' | 'reject'): Promise<boolean>
  /** 新的待审批命令（推给 UI 弹确认卡）。 */
  onApprovalRequest(cb: (a: PendingApproval) => void): () => void
  /** 某审批已结算（批准/拒绝/超时），UI 移除确认卡。 */
  onApprovalResolved(cb: (approvalId: string) => void): () => void
  /** AI/Agent 操作活动流（终端 UI 展示）。 */
  onAiActivity(cb: (a: AiActivity) => void): () => void
  /** 取消 AI/Agent 下发的运行中命令。 */
  cancelCommand?(sessionId: string, cmdId: string): Promise<boolean>
  /** Agent 新建了会话：渲染层打开终端标签页，供人类实时观察 AI 操作。 */
  onExternalSession?(cb: (s: ExternalSessionInfo) => void): () => void
  /** 文件传输进度（上传/下载）。 */
  onFileProgress(cb: (p: { sessionId: string; path: string; direction: 'upload' | 'download'; transferred: number; total: number }) => void): () => void
  /** 剪贴板（终端复制/粘贴用）。 */
  clipboardWriteText?(text: string): Promise<void>
  clipboardReadText?(): Promise<string>
  /** 应用菜单动作（new-session / copy / paste）。 */
  onMenuAction?(cb: (action: string) => void): () => void
  /** 远端文件（SFTP）：列目录。 */
  fileList(sessionId: string, dir: string): Promise<FileEntry[]>
  fileStat(sessionId: string, path: string): Promise<FileEntry>
  /** 下载远端文件到本地（主进程弹保存框）。 */
  fileDownload(sessionId: string, remote: string): Promise<{ ok: boolean; localPath?: string }>
  /** 上传本地文件（可多选）到远端目录（主进程弹选择框）；needConfirm=true 时表示远端已存在，需带 overwrite 与 files 重试。 */
  fileUpload(
    sessionId: string,
    remoteDir: string,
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
  fileDelete(sessionId: string, path: string): Promise<void>
  fileMkdir(sessionId: string, path: string): Promise<void>
  fileRename(sessionId: string, from: string, to: string): Promise<void>
  /** 独立文件连接（FTP）：连接后返回 connId，用 fileConn* 操作。 */
  fileConnect(req: FileConnRequest): Promise<{ connId: string }>
  fileConnList(connId: string, dir: string): Promise<FileEntry[]>
  fileConnStat(connId: string, path: string): Promise<FileEntry>
  fileConnDownload(connId: string, remote: string): Promise<{ ok: boolean; localPath?: string }>
  fileConnUpload(
    connId: string,
    remoteDir: string,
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
  fileConnDelete(connId: string, path: string): Promise<void>
  fileConnMkdir(connId: string, path: string): Promise<void>
  fileConnRename(connId: string, from: string, to: string): Promise<void>
  fileConnClose(connId: string): Promise<void>
  /** 轨迹：查询（按设备/时间/类型/关键字）。 */
  queryTrajectory?(q: TrajectoryQuery): Promise<TrajectoryEvent[]>
  /** 轨迹：摘要统计。 */
  summaryTrajectory?(q?: TrajectoryQuery): Promise<TrajectorySummary>
  /** 活动图谱：节点 + 关系 + 意图。 */
  activityGraph?(q: TrajectoryQuery): Promise<ActivityGraph>
  /** 活动图谱：多会话泳道。 */
  activitySwimlanes?(q: TrajectoryQuery): Promise<ActivitySwimlane[]>
  /** 活动图谱：意图识别。 */
  activityIntents?(q: TrajectoryQuery): Promise<ActivityIntent[]>
}

export const IPC = {
  connect: 'coterm:connect',
  write: 'coterm:write',
  resize: 'coterm:resize',
  sessionPaused: 'coterm:session-paused',
  disconnect: 'coterm:disconnect',
  data: 'coterm:data',
  lines: 'coterm:lines',
  stale: 'coterm:stale',
  partial: 'coterm:partial',
  listSessions: 'coterm:list-sessions',
  readSession: 'coterm:read-session',
  exportReport: 'coterm:export-report',
  deleteSession: 'coterm:delete-session',
  listRules: 'coterm:list-rules',
  highlightRules: 'coterm:highlight-rules',
  pluginsChanged: 'coterm:plugins-changed',
  setShortcuts: 'coterm:set-shortcuts',
  listPlugins: 'coterm:list-plugins',
  pluginRules: 'coterm:plugin-rules',
  installPlugin: 'coterm:install-plugin',
  removePlugin: 'coterm:remove-plugin',
  setPluginEnabled: 'coterm:set-plugin-enabled',
  reloadPlugins: 'coterm:reload-plugins',
  listDevices: 'coterm:list-devices',
  probe: 'coterm:probe',
  diagnose: 'coterm:diagnose',
  explainConnect: 'coterm:explain-connect',
  saveDevice: 'coterm:save-device',
  deleteDevice: 'coterm:delete-device',
  reorderDevices: 'coterm:reorder-devices',
  duplicateDevice: 'coterm:duplicate-device',
  importDevices: 'coterm:import-devices',
  exportDevices: 'coterm:export-devices',
  sessionsDir: 'coterm:sessions-dir',
  setSessionsDir: 'coterm:set-sessions-dir',
  sessionDir: 'coterm:session-dir',
  paste: 'coterm:paste',
  cancelPaste: 'coterm:cancel-paste',
  pasteProgress: 'coterm:paste-progress',
  disconnectAll: 'coterm:disconnect-all',
  replayLines: 'coterm:replay-lines',
  replayRaw: 'coterm:replay-raw',
  diagnoseRaw: 'coterm:diagnose-raw',
  buildInfo: 'coterm:build-info',
  secureStorage: 'coterm:secure-storage',
  state: 'coterm:state',
  listApprovals: 'coterm:list-approvals',
  resolveApproval: 'coterm:resolve-approval',
  approval: 'coterm:approval',
  approvalResolved: 'coterm:approval-resolved',
  aiActivity: 'coterm:ai-activity',
  cancelCommand: 'coterm:cancel-command',
  externalSession: 'coterm:external-session',
  fileProgress: 'coterm:file-progress',
  menuAction: 'coterm:menu-action',
  clipboardRead: 'coterm:clipboard-read',
  clipboardWrite: 'coterm:clipboard-write',
  fileList: 'coterm:file-list',
  fileStat: 'coterm:file-stat',
  fileDownload: 'coterm:file-download',
  fileUpload: 'coterm:file-upload',
  fileDelete: 'coterm:file-delete',
  fileMkdir: 'coterm:file-mkdir',
  fileRename: 'coterm:file-rename',
  fileConnect: 'coterm:file-connect',
  fileConnList: 'coterm:file-conn-list',
  fileConnStat: 'coterm:file-conn-stat',
  fileConnDownload: 'coterm:file-conn-download',
  fileConnUpload: 'coterm:file-conn-upload',
  fileConnDelete: 'coterm:file-conn-delete',
  fileConnMkdir: 'coterm:file-conn-mkdir',
  fileConnRename: 'coterm:file-conn-rename',
  fileConnClose: 'coterm:file-conn-close',
  queryTrajectory: 'coterm:query-trajectory',
  summaryTrajectory: 'coterm:summary-trajectory',
  activityGraph: 'coterm:activity-graph',
  activitySwimlanes: 'coterm:activity-swimlanes',
  activityIntents: 'coterm:activity-intents',
} as const
