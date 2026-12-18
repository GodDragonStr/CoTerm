import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type AiActivity, type CotermApi, type ConnectRequest, type ExternalSessionInfo, type PendingApproval } from './ipc/contract.js'

const api: CotermApi = {
  connect: (req: ConnectRequest) => ipcRenderer.invoke(IPC.connect, req) as Promise<{ sessionId: string; profileId: string }>,
  write: (sessionId: string, data: string) => ipcRenderer.send(IPC.write, { sessionId, data }),
  resize: (sessionId: string, cols: number, rows: number) => ipcRenderer.invoke(IPC.resize, { sessionId, cols, rows }) as Promise<void>,
  setSessionPaused: (sessionId: string, paused: boolean) => ipcRenderer.send(IPC.sessionPaused, { sessionId, paused }),
  disconnect: (sessionId: string) => ipcRenderer.invoke(IPC.disconnect, { sessionId }) as Promise<void>,
  onData: (sessionId: string, cb) => {
    const handler = (_e: unknown, payload: { sessionId: string; chunk: Uint8Array; seq?: number }): void => {
      if (payload.sessionId === sessionId) cb(payload.chunk, payload.seq ?? 0)
    }
    ipcRenderer.on(IPC.data, handler)
    return () => ipcRenderer.off(IPC.data, handler)
  },
  onLines: (sessionId: string, cb) => {
    const handler = (_e: unknown, payload: { sessionId: string; lines: unknown[] }): void => {
      if (payload.sessionId === sessionId) cb(payload.lines as never)
    }
    ipcRenderer.on(IPC.lines, handler)
    return () => ipcRenderer.off(IPC.lines, handler)
  },
  onPartial: (sessionId: string, cb) => {
    const handler = (_e: unknown, payload: { sessionId: string; text: string; spans?: never[] }): void => {
      if (payload.sessionId === sessionId) cb(payload.text, payload.spans ?? [])
    }
    ipcRenderer.on(IPC.partial, handler)
    return () => ipcRenderer.off(IPC.partial, handler)
  },
  onStale: (sessionId: string, cb) => {
    const handler = (_e: unknown, payload: { sessionId: string; idleMs: number }): void => {
      if (payload.sessionId === sessionId) cb(payload.idleMs)
    }
    ipcRenderer.on(IPC.stale, handler)
    return () => ipcRenderer.off(IPC.stale, handler)
  },
  listSessions: (deviceId?: string) => ipcRenderer.invoke(IPC.listSessions, deviceId) as Promise<never[]>,
  readSession: (sessionId: string) => ipcRenderer.invoke(IPC.readSession, sessionId) as Promise<undefined>,
  deleteSession: (sessionId: string) => ipcRenderer.invoke(IPC.deleteSession, sessionId) as Promise<boolean>,
  listRules: () => ipcRenderer.invoke(IPC.listRules) as Promise<Array<{ pattern: string; remark?: string }>>,
  highlightRules: () => ipcRenderer.invoke(IPC.highlightRules) as Promise<never[]>,
  onPluginsChanged: (cb) => {
    const handler = (): void => cb()
    ipcRenderer.on(IPC.pluginsChanged, handler)
    return () => ipcRenderer.off(IPC.pluginsChanged, handler)
  },
  setShortcuts: (map: Record<string, string>) => ipcRenderer.invoke(IPC.setShortcuts, map) as Promise<void>,
  listPlugins: () => ipcRenderer.invoke(IPC.listPlugins) as Promise<never[]>,
  pluginRules: (id: string) => ipcRenderer.invoke(IPC.pluginRules, id) as Promise<never[]>,
  installPlugin: () => ipcRenderer.invoke(IPC.installPlugin) as Promise<never>,
  removePlugin: (id: string) => ipcRenderer.invoke(IPC.removePlugin, id) as Promise<void>,
  setPluginEnabled: (id: string, enabled: boolean) => ipcRenderer.invoke(IPC.setPluginEnabled, { id, enabled }) as Promise<void>,
  reloadPlugins: () => ipcRenderer.invoke(IPC.reloadPlugins) as Promise<void>,
  probe: (host: string, port: number) => ipcRenderer.invoke(IPC.probe, host, port),
  diagnose: (host: string, currentPort?: number) =>
    ipcRenderer.invoke(IPC.diagnose, host, currentPort) as Promise<Array<{ port: number; ok: boolean; service?: 'ssh' | 'telnet' | 'unknown'; current?: boolean; message?: string }>>,
  explainConnect: (error: string, target: { host: string; port: number; protocol: string }) =>
    ipcRenderer.invoke(IPC.explainConnect, error, target),
  listDevices: () => ipcRenderer.invoke(IPC.listDevices) as Promise<never[]>,
  saveDevice: (d: never) => ipcRenderer.invoke(IPC.saveDevice, d) as Promise<{ session: never; warnings: string[] }>,
  deleteDevice: (id: string) => ipcRenderer.invoke(IPC.deleteDevice, id) as Promise<boolean>,
  reorderDevices: (orderedIds: string[]) => ipcRenderer.invoke(IPC.reorderDevices, orderedIds) as Promise<void>,
  duplicateDevice: (id: string) => ipcRenderer.invoke(IPC.duplicateDevice, id) as Promise<never>,
  importDevices: (json: string) => ipcRenderer.invoke(IPC.importDevices, json) as Promise<{ imported: number; skipped: number }>,
  exportDevices: () => ipcRenderer.invoke(IPC.exportDevices) as Promise<{ path: string; json: string }>,
  sessionsDir: () => ipcRenderer.invoke(IPC.sessionsDir) as Promise<string>,
  setSessionsDir: (dir: string) => ipcRenderer.invoke(IPC.setSessionsDir, dir) as Promise<void>,
  sessionDir: (id: string) => ipcRenderer.invoke(IPC.sessionDir, id) as Promise<string | undefined>,
  paste: (sessionId: string, text: string) => ipcRenderer.invoke(IPC.paste, { sessionId, text }) as Promise<void>,
  cancelPaste: (sessionId: string) => ipcRenderer.invoke(IPC.cancelPaste, sessionId) as Promise<void>,
  pasteProgress: (sessionId: string) =>
    ipcRenderer.invoke(IPC.pasteProgress, sessionId) as Promise<{ sent: number; total: number } | undefined>,
  disconnectAll: () => ipcRenderer.invoke(IPC.disconnectAll) as Promise<void>,
  replayLines: (sessionId: string) => ipcRenderer.invoke(IPC.replayLines, sessionId) as Promise<never[]>,
  replayRaw: (sessionId: string) => ipcRenderer.invoke(IPC.replayRaw, sessionId) as Promise<{ data: Uint8Array; seq: number }>,
  buildInfo: () => ipcRenderer.invoke(IPC.buildInfo) as Promise<{ builtAt: string; version: string }>,
  secureStorage: () => ipcRenderer.invoke(IPC.secureStorage) as Promise<boolean>,
  diagnoseRaw: (sessionId: string) => ipcRenderer.invoke(IPC.diagnoseRaw, sessionId) as Promise<{ bytes: Uint8Array; seq: number }>,
  exportReport: (sessionIds: string[], title: string) =>
    ipcRenderer.invoke(IPC.exportReport, { sessionIds, title }) as Promise<{ pngPath: string; pdfPath: string }>,
  onState: (sessionId: string, cb) => {
    const handler = (_e: unknown, payload: { sessionId: string; state: never }): void => {
      if (payload.sessionId === sessionId) cb(payload.state)
    }
    ipcRenderer.on(IPC.state, handler)
    return () => ipcRenderer.off(IPC.state, handler)
  },
  listApprovals: () => ipcRenderer.invoke(IPC.listApprovals) as Promise<PendingApproval[]>,
  resolveApproval: (approvalId: string, decision: 'approve' | 'reject') =>
    ipcRenderer.invoke(IPC.resolveApproval, { approvalId, decision }) as Promise<boolean>,
  onApprovalRequest: (cb) => {
    const handler = (_e: unknown, payload: PendingApproval): void => cb(payload)
    ipcRenderer.on(IPC.approval, handler)
    return () => ipcRenderer.off(IPC.approval, handler)
  },
  onApprovalResolved: (cb) => {
    const handler = (_e: unknown, approvalId: string): void => cb(approvalId)
    ipcRenderer.on(IPC.approvalResolved, handler)
    return () => ipcRenderer.off(IPC.approvalResolved, handler)
  },
  onAiActivity: (cb) => {
    const handler = (_e: unknown, payload: AiActivity): void => cb(payload)
    ipcRenderer.on(IPC.aiActivity, handler)
    return () => ipcRenderer.off(IPC.aiActivity, handler)
  },
  cancelCommand: (sessionId: string, cmdId: string) =>
    ipcRenderer.invoke(IPC.cancelCommand, { sessionId, cmdId }) as Promise<boolean>,
  onExternalSession: (cb) => {
    const handler = (_e: unknown, payload: ExternalSessionInfo): void => cb(payload)
    ipcRenderer.on(IPC.externalSession, handler)
    return () => ipcRenderer.off(IPC.externalSession, handler)
  },
  onFileProgress: (cb) => {
    const handler = (_e: unknown, payload: { sessionId: string; path: string; direction: 'upload' | 'download'; transferred: number; total: number }): void => cb(payload)
    ipcRenderer.on(IPC.fileProgress, handler)
    return () => ipcRenderer.off(IPC.fileProgress, handler)
  },
  clipboardWriteText: (text: string) => ipcRenderer.invoke(IPC.clipboardWrite, text) as Promise<void>,
  clipboardReadText: () => ipcRenderer.invoke(IPC.clipboardRead) as Promise<string>,
  onMenuAction: (cb) => {
    const handler = (_e: unknown, action: string): void => cb(action)
    ipcRenderer.on(IPC.menuAction, handler)
    return () => ipcRenderer.off(IPC.menuAction, handler)
  },
  fileList: (sessionId: string, dir: string) => ipcRenderer.invoke(IPC.fileList, { sessionId, dir }) as Promise<never[]>,
  fileStat: (sessionId: string, path: string) => ipcRenderer.invoke(IPC.fileStat, { sessionId, path }) as Promise<never>,
  fileDownload: (sessionId: string, remote: string) =>
    ipcRenderer.invoke(IPC.fileDownload, { sessionId, remote }) as Promise<{ ok: boolean; localPath?: string }>,
  fileUpload: (sessionId: string, remoteDir: string, opts?: { localPath?: string; remotePath?: string; overwrite?: boolean; files?: string[] }) =>
    ipcRenderer.invoke(IPC.fileUpload, { sessionId, remoteDir, opts }) as Promise<{
      ok: boolean
      remotePath?: string
      needConfirm?: boolean
      localPath?: string
      remotePathSuggestion?: string
      files?: string[]
      conflicts?: string[]
      uploaded?: Array<{ local: string; remote: string }>
    }>,
  fileDelete: (sessionId: string, path: string) => ipcRenderer.invoke(IPC.fileDelete, { sessionId, path }) as Promise<void>,
  fileMkdir: (sessionId: string, path: string) => ipcRenderer.invoke(IPC.fileMkdir, { sessionId, path }) as Promise<void>,
  fileRename: (sessionId: string, from: string, to: string) => ipcRenderer.invoke(IPC.fileRename, { sessionId, from, to }) as Promise<void>,
  fileConnect: (req: unknown) => ipcRenderer.invoke(IPC.fileConnect, req) as Promise<{ connId: string }>,
  fileConnList: (connId: string, dir: string) => ipcRenderer.invoke(IPC.fileConnList, { connId, dir }) as Promise<never[]>,
  fileConnStat: (connId: string, path: string) => ipcRenderer.invoke(IPC.fileConnStat, { connId, path }) as Promise<never>,
  fileConnDownload: (connId: string, remote: string) =>
    ipcRenderer.invoke(IPC.fileConnDownload, { connId, remote }) as Promise<{ ok: boolean; localPath?: string }>,
  fileConnUpload: (connId: string, remoteDir: string, opts?: { localPath?: string; remotePath?: string; overwrite?: boolean; files?: string[] }) =>
    ipcRenderer.invoke(IPC.fileConnUpload, { connId, remoteDir, opts }) as Promise<{
      ok: boolean
      remotePath?: string
      needConfirm?: boolean
      localPath?: string
      remotePathSuggestion?: string
      files?: string[]
      conflicts?: string[]
      uploaded?: Array<{ local: string; remote: string }>
    }>,
  fileConnDelete: (connId: string, path: string) => ipcRenderer.invoke(IPC.fileConnDelete, { connId, path }) as Promise<void>,
  fileConnMkdir: (connId: string, path: string) => ipcRenderer.invoke(IPC.fileConnMkdir, { connId, path }) as Promise<void>,
  fileConnRename: (connId: string, from: string, to: string) => ipcRenderer.invoke(IPC.fileConnRename, { connId, from, to }) as Promise<void>,
  fileConnClose: (connId: string) => ipcRenderer.invoke(IPC.fileConnClose, connId) as Promise<void>,
  queryTrajectory: (q) => ipcRenderer.invoke(IPC.queryTrajectory, q) as Promise<never[]>,
  summaryTrajectory: (q) => ipcRenderer.invoke(IPC.summaryTrajectory, q) as Promise<never>,
  activityGraph: (q) => ipcRenderer.invoke(IPC.activityGraph, q) as Promise<never>,
  activitySwimlanes: (q) => ipcRenderer.invoke(IPC.activitySwimlanes, q) as Promise<never[]>,
  activityIntents: (q) => ipcRenderer.invoke(IPC.activityIntents, q) as Promise<never[]>,
}

contextBridge.exposeInMainWorld('coterm', api)
