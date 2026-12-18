import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, safeStorage, type MenuItemConstructorOptions } from 'electron'
import { execSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { EventBus } from '@coterm/core/obs/events'
import { Metrics } from '@coterm/core/obs/metrics'
import { checkPreflight } from '@coterm/core/platform/preflight'
import { readFile } from 'node:fs/promises'
import { PluginHost } from '@coterm/plugin-host'
import { PluginManager } from './plugins.js'
import { genericTelnet } from '@coterm/core/device/profiles/generic-telnet'
import type { HighlightSpan } from '@coterm/core/transcript/types'
import { createHandlers } from './ipc/handlers.js'
import { IPC, windowIdOf, type ConnectRequest } from './ipc/contract.js'
import { EventLog } from './mcp/events.js'
import { startMcpServer } from './mcp/server.js'
import { TrajectoryService, type TrajectoryQuery } from './trajectory.js'
import { ActivitySourcesService } from './activity-sources.js'
import type { ActivityOptions } from './activity.js'
import { FrameBatcher } from './net/frame-batcher.js'

app.setName('CoTerm')
if (process.platform === 'linux') app.commandLine.appendSwitch('class', 'CoTerm')

// 主进程兜底：任何"漏网"的 socket/EventEmitter 'error' 或未处理的 Promise 拒绝，
// 都不允许让终端应用崩溃（否则 Electron 会弹 "Uncaught Exception: read ECONNRESET" 错误框）。
// 根因已在各 socket 上补了常驻 error 监听；这里是最后一道防线：只记录，不退出。
process.on('uncaughtException', (err) => {
  console.error('[CoTerm] 未捕获异常（已拦截，不崩溃）：', err)
})
process.on('unhandledRejection', (reason) => {
  console.error('[CoTerm] 未处理的 Promise 拒绝（已拦截）：', reason)
})

const lineBuffers = new Map<string, never[]>()
const pendingLines = new Map<string, never[]>()
let mainWindow: BrowserWindow | null = null
let shortcutOverrides: Record<string, string> = {}

const rawBuffers = new Map<string, Uint8Array[]>()
const rawBufferBytes = new Map<string, number>()
/** 最近 4KB 原始字节（诊断用，独立于 replay 缓冲，不会被清空）。 */
const rawTail = new Map<string, Uint8Array[]>()
const rawSeq = new Map<string, number>()
const lineTimers = new Map<string, ReturnType<typeof setTimeout>>()
/** 每会话的原始字节合并器：把高频 chunk 按帧合并后再发 IPC。 */
const dataBatchers = new Map<string, FrameBatcher>()

const bus = new EventBus()
const metrics = new Metrics()
const dataDir = process.env['COTERM_DATA_DIR'] ?? join(homedir(), '.coterm')
/** 轨迹捕捉（AI 感知器）：订阅事件总线并落盘 trajectory.jsonl。 */
const trajectory = new TrajectoryService({
  bus,
  filePath: join(dataDir, 'trajectory.jsonl'),
  enabled: process.env['COTERM_TRAJECTORY'] !== '0',
})
const activitySources = new ActivitySourcesService({ dataDir })
try {
  const restored = trajectory.loadFromDiskSync()
  if (restored > 0) console.log(`[CoTerm] 已恢复历史轨迹 ${restored} 条`)
} catch {
  // 历史损坏不影响启动
}

function platformInfo(): { lddVersion: string; ldconfigOutput: string } {
  const run = (cmd: string): string => {
    try {
      return execSync(cmd, { encoding: 'utf8' })
    } catch {
      return ''
    }
  }
  return { lddVersion: run('ldd --version'), ldconfigOutput: run('ldconfig -p') }
}

async function createWindow(): Promise<BrowserWindow> {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    icon: join(__dirname, 'icon.png'),
    backgroundColor: '#101418',
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  await win.loadFile(join(__dirname, 'renderer', 'index.html'))
  return win
}

app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  try {
  // 注意：IPC 必须先于窗口创建注册，否则渲染层挂载时的首次调用会报 No handler registered
  // 高亮插件：独立子进程。窗口与 IPC 必须先就绪——插件启动绝不能挡住"能不能连设备"。
  // 打包后的机器没有系统 node，用 Electron 自己的 node 运行时跑插件。
  const pluginHost = new PluginHost({ env: { ELECTRON_RUN_AS_NODE: '1' }, maxCallMs: 3000 })
  const pluginManager = new PluginManager({
    host: pluginHost,
    builtinDir: join(__dirname, 'plugins'),
    userDir: join(dataDir, 'plugins'),
    stateFile: join(dataDir, 'plugins.json'),
  })
  const highlighter = (line: { text: string; kind: string }): HighlightSpan[] =>
    pluginHost.highlight('highlighter-rules', line) as HighlightSpan[]
  const pluginsReady =
    process.env['COTERM_DISABLE_PLUGINS'] === '1' ? Promise.resolve() : pluginManager.init().catch(() => undefined)
  const notifyPluginsChanged = (): void => {
    if (mainWindow !== null && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.pluginsChanged)
  }

  // 密码编解码：优先系统密钥环（safeStorage），不可用时退回明文并在界面告警
  const secretCodec = {
    secure: safeStorage.isEncryptionAvailable(),
    encrypt(plain: string): string {
      if (!safeStorage.isEncryptionAvailable()) {
        return `plain:v1:${Buffer.from(plain, 'utf8').toString('base64')}`
      }
      return `enc:v1:${safeStorage.encryptString(plain).toString('base64')}`
    },
    decrypt(blob: string): string {
      if (blob.startsWith('enc:v1:')) {
        return safeStorage.decryptString(Buffer.from(blob.slice('enc:v1:'.length), 'base64'))
      }
      if (blob.startsWith('plain:v1:')) {
        return Buffer.from(blob.slice('plain:v1:'.length), 'base64').toString('utf8')
      }
      throw new Error('unknown secret format')
    },
  }

  const api = createHandlers({
    secretCodec,
    highlighter,
    bus,
    metrics,
    profile: genericTelnet,
    preflight: () => checkPreflight(platformInfo()),
    pickSavePath: async (defaultName: string) => {
      const win = mainWindow
      const opts = { defaultPath: defaultName }
      const r = win !== null ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
      return r.canceled || r.filePath === '' ? undefined : r.filePath
    },
    pickOpenPath: async () => {
      const win = mainWindow
      const opts = { properties: ['openFile' as const] }
      const r = win !== null ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      return r.canceled || r.filePaths.length === 0 ? undefined : r.filePaths[0]
    },
    pickOpenPaths: async () => {
      const win = mainWindow
      const opts = { properties: ['openFile' as const, 'multiSelections' as const] }
      const r = win !== null ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      return r.canceled || r.filePaths.length === 0 ? undefined : r.filePaths
    },
    progress: (p) => {
      if (mainWindow !== null && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.fileProgress, p)
    },
    sink: {
      lines: (sessionId, lines) => {
        // IPC 推送在渲染层注册监听之前发生的行会丢（登录 banner/MOTD）：
        // 主进程按会话缓冲，渲染层订阅时一次性补发。
        const buf = lineBuffers.get(sessionId) ?? []
        const pending = pendingLines.get(sessionId) ?? []
        // 海量刷屏：限制内存与单批 IPC 行数（渲染层行号按缓冲区尾部对齐，不依赖全量元数据）
        for (const l of lines) {
          buf.push(l as never)
          pending.push(l as never)
        }
        if (buf.length > 20_000) buf.splice(0, buf.length - 20_000)
        if (pending.length > 4000) pending.splice(0, pending.length - 4000)
        lineBuffers.set(sessionId, buf)
        pendingLines.set(sessionId, pending)

        // 合并发送：真机 show isis adj 能在一秒内吐几百个 chunk，
        // 逐 chunk 发 IPC 会把渲染进程淹没。按 16ms 合并成一批。
        if (lineTimers.has(sessionId)) return
        lineTimers.set(
          sessionId,
          setTimeout(() => {
            lineTimers.delete(sessionId)
            const batch = pendingLines.get(sessionId) ?? []
            pendingLines.set(sessionId, [])
            if (batch.length > 0 && mainWindow !== null && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send(IPC.lines, { sessionId, lines: batch })
            }
          }, 16),
        )
      },
      data: (sessionId, chunk) => {
        // 原始字节缓冲：渲染层订阅前的内容（banner/MOTD）也要能完整重放给 VT 解释器。
        // 每块带递增序号：重放快照 + 实时推送之间会重叠，渲染层靠序号去重，
        // 否则粘贴/回显的尾部会被重复写两遍（表现为 "show clocklock"）。
        const buf = rawBuffers.get(sessionId) ?? []
        buf.push(chunk)
        // 按字节上限裁剪 replay 缓冲（默认 8MB）：避免高吞吐刷屏时内存无限增长
        let rbytes = (rawBufferBytes.get(sessionId) ?? 0) + chunk.length
        while (rbytes > 8 * 1024 * 1024 && buf.length > 1) {
          const dropped = buf.shift() as Uint8Array
          rbytes -= dropped.length
        }
        if (buf.length > 20_000) buf.splice(0, buf.length - 20_000)
        rawBufferBytes.set(sessionId, rbytes)
        rawBuffers.set(sessionId, buf)
        const seq = (rawSeq.get(sessionId) ?? 0) + 1
        rawSeq.set(sessionId, seq)

        const tail = rawTail.get(sessionId) ?? []
        tail.push(chunk)
        let total = tail.reduce((n, c) => n + c.length, 0)
        while (total > 4096 && tail.length > 0) {
          const dropped = tail.shift() as Uint8Array
          total -= dropped.length
        }
        rawTail.set(sessionId, tail)
        // 屏幕字节同样按帧合并（与 lines 一致）：真机刷屏时逐 chunk 发 IPC 会淹没渲染进程。
        // 注意：合并只影响 IPC 频率，rawBuffers 仍逐块保留，replay 语义不变。
        let batcher = dataBatchers.get(sessionId)
        if (batcher === undefined) {
          batcher = new FrameBatcher({
            intervalMs: 16,
            onFlush: (data, batchSeq) => {
              if (mainWindow !== null && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send(IPC.data, { sessionId, chunk: data, seq: batchSeq })
              }
            },
          })
          dataBatchers.set(sessionId, batcher)
        }
        batcher.push(chunk, seq)
      },
      state: (sessionId, state) => mainWindow?.webContents.send(IPC.state, { sessionId, state }),
      stale: (sessionId, idleMs) => mainWindow?.webContents.send(IPC.stale, { sessionId, idleMs }),
      partial: (sessionId, text, spans) => mainWindow?.webContents.send(IPC.partial, { sessionId, text, spans }),
      externalSession: (info) => {
        if (mainWindow !== null && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.externalSession, info)
      },
      aiActivity: (activity) => {
        if (mainWindow !== null && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.aiActivity, activity)
      },
    },
  })

  // 行/状态/原始流在 connect 之前无法拿到 sessionId，因此由 handlers 在建会话时就转发：
  ipcMain.handle(IPC.connect, async (_e, req: ConnectRequest) => {
    const { sessionId } = await api.connect(req)
    return { sessionId }
  })
  ipcMain.on(IPC.write, (_e, p: { sessionId: string; data: string }) => api.write(p.sessionId, p.data))
  ipcMain.handle(IPC.resize, (_e, p: { sessionId: string; cols: number; rows: number }) => api.resize(p.sessionId, p.cols, p.rows))
  ipcMain.on(IPC.sessionPaused, (_e, p: { sessionId: string; paused: boolean }) => api.setSessionPaused?.(p.sessionId, p.paused))
  ipcMain.handle(IPC.disconnect, (_e, p: { sessionId: string }) => api.disconnect(p.sessionId))
  ipcMain.handle(IPC.listSessions, (_e, deviceId?: string) => api.listSessions(deviceId))
  ipcMain.handle(IPC.readSession, (_e, sessionId: string) => api.readSession(sessionId))
  ipcMain.handle(IPC.exportReport, (_e, p: { sessionIds: string[]; title: string }) => api.exportReport(p.sessionIds, p.title))
  ipcMain.handle(IPC.deleteSession, (_e, sessionId: string) => api.deleteSession(sessionId))
  ipcMain.handle(IPC.listRules, () => api.listRules())
  ipcMain.handle(IPC.highlightRules, async () => {
    await pluginsReady
    return pluginManager.highlightRules()
  })
  ipcMain.handle(IPC.listPlugins, () => pluginManager.list())
  ipcMain.handle(IPC.pluginRules, (_e, id: string) => pluginManager.list().find((p) => p.id === id)?.rules ?? [])
  ipcMain.handle(IPC.installPlugin, async () => {
    const win = mainWindow
    const opts = { properties: ['openDirectory' as const] }
    const r = win !== null ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || r.filePaths.length === 0) return undefined
    const info = await pluginManager.install(r.filePaths[0])
    notifyPluginsChanged()
    return info
  })
  ipcMain.handle(IPC.removePlugin, async (_e, id: string) => {
    await pluginManager.remove(id)
    notifyPluginsChanged()
  })
  ipcMain.handle(IPC.setPluginEnabled, async (_e, p: { id: string; enabled: boolean }) => {
    await pluginManager.setEnabled(p.id, p.enabled)
    notifyPluginsChanged()
  })
  ipcMain.handle(IPC.reloadPlugins, async () => {
    await pluginManager.reload()
    notifyPluginsChanged()
  })
  ipcMain.handle(IPC.listDevices, () => api.listDevices())
  ipcMain.handle(IPC.probe, (_e, host: string, port: number) => api.probe(host, port))
  ipcMain.handle(IPC.diagnose, (_e, host: string, currentPort?: number) => api.diagnose(host, currentPort))
  ipcMain.handle(IPC.explainConnect, (_e, error: string, target: { host: string; port: number; protocol: string }) => api.explainConnect(error, target))
  ipcMain.handle(IPC.saveDevice, (_e, d: never) => api.saveDevice(d))
  ipcMain.handle(IPC.deleteDevice, (_e, id: string) => api.deleteDevice(id))
  ipcMain.handle(IPC.reorderDevices, (_e, ids: string[]) => api.reorderDevices(ids))
  ipcMain.handle(IPC.duplicateDevice, (_e, id: string) => api.duplicateDevice(id))
  ipcMain.handle(IPC.fileList, (_e, p: { sessionId: string; dir: string }) => api.fileList(p.sessionId, p.dir))
  ipcMain.handle(IPC.fileStat, (_e, p: { sessionId: string; path: string }) => api.fileStat(p.sessionId, p.path))
  ipcMain.handle(IPC.fileDownload, (_e, p: { sessionId: string; remote: string }) => api.fileDownload(p.sessionId, p.remote))
  ipcMain.handle(IPC.fileUpload, (_e, p: { sessionId: string; remoteDir: string; opts?: { localPath?: string; remotePath?: string; overwrite?: boolean } }) => api.fileUpload(p.sessionId, p.remoteDir, p.opts))
  ipcMain.handle(IPC.fileDelete, (_e, p: { sessionId: string; path: string }) => api.fileDelete(p.sessionId, p.path))
  ipcMain.handle(IPC.fileMkdir, (_e, p: { sessionId: string; path: string }) => api.fileMkdir(p.sessionId, p.path))
  ipcMain.handle(IPC.fileRename, (_e, p: { sessionId: string; from: string; to: string }) => api.fileRename(p.sessionId, p.from, p.to))
  ipcMain.handle(IPC.fileConnect, (_e, req) => api.fileConnect(req))
  ipcMain.handle(IPC.fileConnList, (_e, p: { connId: string; dir: string }) => api.fileConnList(p.connId, p.dir))
  ipcMain.handle(IPC.fileConnStat, (_e, p: { connId: string; path: string }) => api.fileConnStat(p.connId, p.path))
  ipcMain.handle(IPC.fileConnDownload, (_e, p: { connId: string; remote: string }) => api.fileConnDownload(p.connId, p.remote))
  ipcMain.handle(IPC.fileConnUpload, (_e, p: { connId: string; remoteDir: string; opts?: { localPath?: string; remotePath?: string; overwrite?: boolean } }) => api.fileConnUpload(p.connId, p.remoteDir, p.opts))
  ipcMain.handle(IPC.fileConnDelete, (_e, p: { connId: string; path: string }) => api.fileConnDelete(p.connId, p.path))
  ipcMain.handle(IPC.fileConnMkdir, (_e, p: { connId: string; path: string }) => api.fileConnMkdir(p.connId, p.path))
  ipcMain.handle(IPC.fileConnRename, (_e, p: { connId: string; from: string; to: string }) => api.fileConnRename(p.connId, p.from, p.to))
  ipcMain.handle(IPC.fileConnClose, (_e, connId: string) => api.fileConnClose(connId))
  ipcMain.handle(IPC.queryTrajectory, (_e, q: TrajectoryQuery) => trajectory.query(q))
  ipcMain.handle(IPC.summaryTrajectory, (_e, q: TrajectoryQuery) => trajectory.summary(q))
  const deviceNameMap = async (): Promise<Record<string, string>> => {
    try {
      const list = await api.listDevices()
      return Object.fromEntries(list.map((d) => [d.id, d.name]))
    } catch {
      return {}
    }
  }
  const activityOptions = async (q: TrajectoryQuery): Promise<ActivityOptions> => {
    const collected = await activitySources.collect(q)
    return { deviceNames: await deviceNameMap(), external: collected.items, sourceStatus: collected.sources }
  }
  ipcMain.handle(IPC.activityGraph, async (_e, q: TrajectoryQuery) => trajectory.activityGraph(q, await activityOptions(q)))
  ipcMain.handle(IPC.activitySwimlanes, async (_e, q: TrajectoryQuery) => trajectory.activitySwimlanes(q, await activityOptions(q)))
  ipcMain.handle(IPC.activityIntents, async (_e, q: TrajectoryQuery) => trajectory.activityIntents(q, await activityOptions(q)))
  ipcMain.handle(IPC.importDevices, (_e, json: string) => api.importDevices(json))
  ipcMain.handle(IPC.exportDevices, () => api.exportDevices())
  ipcMain.handle(IPC.sessionsDir, () => api.sessionsDir())
  ipcMain.handle(IPC.setSessionsDir, (_e, dir: string) => api.setSessionsDir(dir))
  ipcMain.handle(IPC.sessionDir, (_e, id: string) => api.sessionDir(id))
  ipcMain.handle(IPC.paste, (_e, p: { sessionId: string; text: string }) => api.paste(p.sessionId, p.text))
  ipcMain.handle(IPC.cancelPaste, (_e, id: string) => api.cancelPaste(id))
  ipcMain.handle(IPC.pasteProgress, (_e, id: string) => api.pasteProgress(id))
  ipcMain.handle(IPC.disconnectAll, () => api.disconnectAll())
  // 所有 IPC 处理器必须在开窗之前注册：渲染层一挂载就会调用 buildInfo/replayRaw，
  // 若处理器晚于 createWindow 注册，会出现 "No handler registered" 竞态（状态栏显示"未知"）。
  ipcMain.handle(IPC.buildInfo, async () => {
    try {
      const raw = await readFile(join(__dirname, 'build.json'), 'utf8')
      return JSON.parse(raw) as { builtAt: string; version: string }
    } catch {
      return { builtAt: '', version: app.getVersion() }
    }
  })
  ipcMain.handle(IPC.secureStorage, () => secretCodec.secure)
  ipcMain.handle(IPC.diagnoseRaw, (_e, sessionId: string) => {
    const tail = rawTail.get(sessionId) ?? []
    const total = tail.reduce((n, c) => n + c.length, 0)
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of tail) {
      bytes.set(chunk, offset)
      offset += chunk.length
    }
    return { bytes, seq: rawSeq.get(sessionId) ?? 0 }
  })
  ipcMain.handle(IPC.replayRaw, (_e, sessionId: string) => {
    // 不清空：标签切回 / 终端重挂载时要能再次重放历史（否则"切回变空白"）。缓冲本身有上限。
    const buf = rawBuffers.get(sessionId) ?? []
    const seq = rawSeq.get(sessionId) ?? 0
    const total = buf.reduce((n, c) => n + c.length, 0)
    const out = new Uint8Array(total)
    let offset = 0
    for (const chunk of buf) {
      out.set(chunk, offset)
      offset += chunk.length
    }
    return { data: out, seq }
  })
  ipcMain.handle(IPC.replayLines, (_e, sessionId: string) => {
    // 同样不清空：切回标签要能重建行号侧栏
    return lineBuffers.get(sessionId) ?? []
  })
  ipcMain.handle(IPC.listApprovals, () => api.agent.listApprovals())
  ipcMain.handle(IPC.resolveApproval, (_e, p: { approvalId: string; decision: 'approve' | 'reject' }) =>
    api.agent.resolveApproval(p.approvalId, p.decision),
  )
  ipcMain.handle(IPC.cancelCommand, (_e, p: { sessionId: string; cmdId: string }) =>
    api.agent.cancelCommand(p.sessionId, p.cmdId),
  )

  // 把 AI 操作与审批事件转发给渲染层（人机共视：人类能看到 AI 的每一步，并知道落在哪个窗口）
  const actorFieldsOf = (actor: { name?: string; intent?: string } | undefined): { name?: string; intent?: string } => ({
    ...(actor?.name === undefined ? {} : { name: actor.name }),
    ...(actor?.intent === undefined ? {} : { intent: actor.intent }),
  })
  const windowFieldsOf = (sessionId: string): { windowId: string; windowTitle?: string } => {
    const info = api.windowInfo(sessionId)
    return { windowId: windowIdOf(sessionId), ...(info === undefined ? {} : { windowTitle: info.title }) }
  }
  bus.subscribe((event) => {
    // 会话关闭：清理该会话的所有缓冲与定时器（否则长跑应用内存只增不减）
    if (event.type === 'session.closed') {
      const sid = event.sessionId
      dataBatchers.get(sid)?.dispose()
      dataBatchers.delete(sid)
      const lineTimer = lineTimers.get(sid)
      if (lineTimer !== undefined) clearTimeout(lineTimer)
      lineTimers.delete(sid)
      lineBuffers.delete(sid)
      pendingLines.delete(sid)
      rawBuffers.delete(sid)
      rawBufferBytes.delete(sid)
      rawTail.delete(sid)
      rawSeq.delete(sid)
      return
    }
    const win = mainWindow
    if (win === null || win.isDestroyed()) return
    if (event.type === 'command.pending_approval') {
      win.webContents.send(IPC.approval, {
        approvalId: event.approvalId,
        sessionId: event.sessionId,
        ...windowFieldsOf(event.sessionId),
        command: event.command,
        actor: event.actor,
        reason: event.reason,
        expiresAt: event.expiresAt,
      })
    } else if (event.type === 'command.approved' || event.type === 'command.rejected') {
      win.webContents.send(IPC.approvalResolved, event.approvalId)
    } else if (event.type === 'command.sent' && event.actor?.kind === 'ai') {
      win.webContents.send(IPC.aiActivity, {
        sessionId: event.sessionId,
        ...windowFieldsOf(event.sessionId),
        cmdId: event.cmdId,
        command: event.command,
        ...actorFieldsOf(event.actor),
        status: 'running',
        elapsedMs: 0,
        lineCount: 0,
        t: event.t,
      })
    } else if (event.type === 'command.progress' && event.actor?.kind === 'ai') {
      win.webContents.send(IPC.aiActivity, {
        sessionId: event.sessionId,
        ...windowFieldsOf(event.sessionId),
        cmdId: event.cmdId,
        command: event.command,
        ...actorFieldsOf(event.actor),
        status: 'running',
        elapsedMs: event.elapsedMs,
        lineCount: event.lineCount,
        ...(event.lastLine === undefined ? {} : { lastLine: event.lastLine }),
        t: event.t,
      })
    } else if (event.type === 'command.done' && event.actor?.kind === 'ai' && event.sessionId !== undefined && event.command !== undefined) {
      win.webContents.send(IPC.aiActivity, {
        sessionId: event.sessionId,
        ...windowFieldsOf(event.sessionId),
        cmdId: event.cmdId,
        command: event.command,
        ...actorFieldsOf(event.actor),
        status: event.cancelled === true ? 'cancelled' : event.timedOut ? 'timeout' : 'ok',
        elapsedMs: event.ms,
        ...(event.lineCount === undefined ? {} : { lineCount: event.lineCount }),
        ...(event.lastLine === undefined ? {} : { lastLine: event.lastLine }),
        t: Date.now(),
      })
    }
  })

  // IPC 全部就绪后再开窗，避免渲染层早期调用落到"未注册处理器"的竞态
  mainWindow = await createWindow()

  // 自定义应用菜单：默认菜单的 CmdOrCtrl+C/V/X/A/Z/W/R 会抢走终端按键（如 Ctrl+C=SIGINT）。
  // 复制/粘贴用 Ctrl+Shift+C/V，其余功能键避开单 Ctrl 组合。
  const sendMenu = (action: string): void => {
    if (mainWindow !== null && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.menuAction, action)
  }
  const shortcutLabel = (action: string, fallback?: string): string | undefined => {
    const combo = shortcutOverrides[action]
    const picked = combo !== undefined ? combo : fallback
    return picked === undefined || picked === '' ? undefined : picked
  }
  const installMenu = (): void => {
  // 可配置快捷键统一由渲染层处理（不注册 Electron accelerator，避免吞键/系统快捷键冲突），菜单里显示当前组合键
  const mi = (label: string, action: string, fallback: string | undefined, click: () => void): MenuItemConstructorOptions => {
    const combo = shortcutLabel(action, fallback)
    return { label: combo === undefined ? label : `${label}  (${combo})`, click }
  }
  const menuTemplate: MenuItemConstructorOptions[] = [
    {
      label: '文件',
      submenu: [
        { label: '新建会话', accelerator: 'CommandOrControl+Shift+N', click: () => sendMenu('new-session') },
        { type: 'separator' },
        { label: '退出', accelerator: 'CommandOrControl+Shift+Q', role: 'quit' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        mi('复制', 'copy', 'CommandOrControl+Shift+C', () => sendMenu('copy')),
        mi('粘贴', 'paste', 'CommandOrControl+Shift+V', () => sendMenu('paste')),
        mi('查找', 'find', 'CommandOrControl+F', () => sendMenu('find')),
        { type: 'separator' },
        { label: '全选（页面）', accelerator: 'CommandOrControl+Shift+A', role: 'selectAll' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { label: '重新加载', accelerator: 'CommandOrControl+Shift+R', role: 'reload' },
        { label: '开发者工具', accelerator: 'F12', role: 'toggleDevTools' },
        { type: 'separator' },
        {
          label: '放大',
          click: () => {
            if (mainWindow !== null) mainWindow.webContents.setZoomLevel(mainWindow.webContents.getZoomLevel() + 0.5)
          },
        },
        {
          label: '缩小',
          click: () => {
            if (mainWindow !== null) mainWindow.webContents.setZoomLevel(mainWindow.webContents.getZoomLevel() - 0.5)
          },
        },
        {
          label: '实际大小',
          click: () => {
            if (mainWindow !== null) mainWindow.webContents.setZoomLevel(0)
          },
        },
        { type: 'separator' },
        { label: '全屏', accelerator: 'F11', role: 'togglefullscreen' },
        mi('清屏', 'clear', 'CommandOrControl+Shift+K', () => sendMenu('clear')),
        mi('纯净窗口模式', 'zen', 'CommandOrControl+Shift+Z', () => sendMenu('zen-toggle')),
        { type: 'separator' },
        mi('快捷键设置', 'shortcuts-menu', undefined, () => sendMenu('shortcuts')),
      ],
    },
    {
      label: '窗口',
      submenu: [
        mi('上一个标签', 'tabPrev', undefined, () => sendMenu('prev-tab')),
        mi('下一个标签', 'tabNext', undefined, () => sendMenu('next-tab')),
        { type: 'separator' },
        { label: '最小化', role: 'minimize' },
        {
          label: '最大化 / 还原',
          click: () => {
            if (mainWindow === null) return
            if (mainWindow.isMaximized()) mainWindow.unmaximize()
            else mainWindow.maximize()
          },
        },
        { type: 'separator' },
        { label: '关闭', accelerator: 'CommandOrControl+Shift+W', role: 'close' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '关于 CoTerm',
          click: () => {
            if (mainWindow !== null) {
              void dialog.showMessageBox(mainWindow, {
                type: 'info',
                title: '关于 CoTerm',
                message: 'CoTerm',
                detail: '网络设备终端连接器（AI 原生）',
              })
            }
          },
        },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate))
  }
  installMenu()
  ipcMain.handle(IPC.setShortcuts, (_e, map: Record<string, string>) => {
    shortcutOverrides = { ...map }
    installMenu()
  })
  ipcMain.handle(IPC.clipboardRead, () => clipboard.readText())
  ipcMain.handle(IPC.clipboardWrite, (_e, text: string) => clipboard.writeText(text))
  // 插件初始化可能早于或晚于窗口就绪：就绪后再通知一次，确保渲染层拿到最新规则
  void pluginsReady.then(() => notifyPluginsChanged())

  // AI 原生：内嵌 MCP HTTP server，让外部 Agent 原生操作终端（COTERM_DISABLE_MCP=1 可关）
  if (process.env['COTERM_DISABLE_MCP'] !== '1') {
    try {
      const portRaw = process.env['COTERM_MCP_PORT']
      const portNum = portRaw !== undefined && /^\d+$/.test(portRaw) ? Number(portRaw) : undefined
      const mcpPort = portNum !== undefined && portNum > 0 && portNum < 65536 ? portNum : undefined
      const tokenRaw = process.env['COTERM_MCP_TOKEN']
      const mcpToken = tokenRaw !== undefined && tokenRaw !== '' ? tokenRaw : undefined
      const mcp = await startMcpServer({
        bridge: api.agent,
        events: new EventLog(bus),
        trajectory,
        activitySources,
        dataDir,
        ...(mcpPort === undefined ? {} : { port: mcpPort }),
        ...(mcpToken === undefined ? {} : { token: mcpToken }),
      })
      console.log(`[CoTerm] MCP 接入已启动：${mcp.url}`)
    } catch (err) {
      console.error('[CoTerm] MCP 启动失败（不影响终端）：', err)
    }
  }

// 退出前断开全部会话：正常关窗的会话记录也应标记为正常关闭（ui-audit P1#8）
let quitting = false
app.on('before-quit', (e) => {
  if (quitting) return
  quitting = true
  e.preventDefault()
  void api
    .disconnectAll()
    .then(() => pluginManager.stop())
    .then(() => app.quit())
    .catch(() => app.quit())
})


  } catch (err) {
    // 初始化失败必须留下痕迹：否则表现是"窗口在、但连不上（No handler registered）"
    console.error('CoTerm 初始化失败：', err)
  }
})

app.on('window-all-closed', () => app.quit())
