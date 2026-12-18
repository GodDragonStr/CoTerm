import { randomUUID } from 'node:crypto'
import type { DeviceProfile } from '@coterm/core/device/profile'
import type { PreflightResult } from '@coterm/core/platform/preflight'
import type { EventBus } from '@coterm/core/obs/events'
import type { Metrics } from '@coterm/core/obs/metrics'
import type { Actor, HighlightSpan, TranscriptLine, TransportState } from '@coterm/core/transcript/types'
import { TelnetTransport } from '@coterm/transport-telnet'
import { SshTransport } from '@coterm/transport-ssh'
import type { FileEntry, SftpSession } from '@coterm/transport-ssh'
import { SerialTransport } from '@coterm/transport-serial'
import { LocalShellTransport } from '@coterm/transport-local'
import { connectFtp, type FileTransfer } from '@coterm/transport-ftp'
import { FileSessionIndex, SessionRecorder, readMeta, readSessionContent, type SessionContent, type SessionMeta, type SessionSummary } from '@coterm/record'
import { SessionStore, plainCodec, sessionFileIn, validateSession, type SecretCodec, type Session, type SessionInput } from '../store/sessions.js'
import { PasteController } from '../session-paste.js'
import { diagnosePorts, explainConnectError, probeTcp } from '../net/probe.js'
import { renderReportHtml } from '@coterm/report'
import { profileById } from '@coterm/core/device/detect'
import { genericTelnet } from '@coterm/core/device/profiles/generic-telnet'
import { DeviceSession, type TransportLike } from '../session.js'
import { homedir } from 'node:os'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { windowIdOf, type AiActivity, type ConnectRequest, type CotermApi, type ExternalSessionInfo, type FileConnRequest, type TerminalWindowInfo } from './contract.js'
import type { AgentBridge, AgentSessionInfo, ApprovalInfo } from '../mcp/bridge.js'
import { normalizeIntent } from '../mcp/intent.js'

export interface HandlerDeps {
  bus: EventBus
  metrics?: Metrics
  profile?: DeviceProfile
  preflight?: () => PreflightResult
  createTransport?: (o: {
    bus: EventBus
    profile: DeviceProfile
    protocol?: 'telnet' | 'ssh' | 'serial' | 'local'
    allowLegacyAlgorithms?: boolean
    sessionId?: string
    shell?: string
    cwd?: string
  }) => TransportLike
  now?: () => number
  /** 连接后跑能力探测（关分页/宽度/时钟）。测试可注入空实现避免真等超时。 */
  probe?: (session: DeviceSession) => Promise<void>
  /** 落盘根目录；缺省为 `$COTERM_DATA_DIR` 或 `~/.coterm`。 */
  dataDir?: string
  /** 密码编解码器（Electron safeStorage；缺省退化为明文编码）。 */
  secretCodec?: SecretCodec
  /** 会话保存根目录（可在界面里自定义）；缺省同 dataDir。 */
  sessionsDir?: string
  /** 报告导出（Electron 环境下由离屏窗口实现；测试可注入）。 */
  exportReport?: (o: { html: string; outDir: string; baseName: string }) => Promise<{ pngPath: string; pdfPath: string }>
  /** 选择本地保存路径（下载）；缺省表示不可用（返回 undefined）。 */
  pickSavePath?: (defaultName: string) => Promise<string | undefined>
  /** 选择本地文件（上传）；缺省表示不可用。 */
  pickOpenPath?: () => Promise<string | undefined>
  /** 选择本地文件（多选，上传）；缺省回退 pickOpenPath。 */
  pickOpenPaths?: () => Promise<string[] | undefined>
  /** 文件传输进度（上传/下载）；由主进程转发到渲染层显示进度条。 */
  progress?: (p: { sessionId: string; path: string; direction: 'upload' | 'download'; transferred: number; total: number }) => void
  /** 高亮器（由插件宿主提供；缺省则不高亮）。 */
  highlighter?: (line: { text: string; kind: string }) => HighlightSpan[]
  /** 会话一创建就挂上的下游（渲染层）。必须在 connect 之前接好，否则 banner 与首个提示符会丢。 */
  sink?: {
    lines: (sessionId: string, lines: TranscriptLine[]) => void
    data: (sessionId: string, chunk: Uint8Array) => void
    state: (sessionId: string, state: TransportState) => void
    stale?: (sessionId: string, idleMs: number) => void
    partial?: (sessionId: string, text: string, spans: HighlightSpan[]) => void
    /** Agent 通过 MCP 新建的会话：通知渲染层打开实时可见的终端标签页。 */
    externalSession?: (info: ExternalSessionInfo) => void
    /** AI 非命令操作活动（打开/连接/断开/调尺寸/审批等）。 */
    aiActivity?: (activity: AiActivity) => void
  }
}

type TransportFactory = NonNullable<HandlerDeps['createTransport']>

/** 把同一逻辑会话的续接段合并为一条历史记录（最新段 id 为入口，行数/开始时间累计）。 */
function groupSessionChains(list: SessionSummary[]): SessionSummary[] {
  const groups = new Map<string, SessionSummary[]>()
  for (const s of list) {
    const root = s.rootSessionId ?? s.sessionId
    const arr = groups.get(root) ?? []
    arr.push(s)
    groups.set(root, arr)
  }
  const out: SessionSummary[] = []
  for (const segments of groups.values()) {
    if (segments.length === 1) {
      out.push(segments[0] as SessionSummary)
      continue
    }
    segments.sort((a, b) => a.startedAt - b.startedAt || (a.segmentIndex ?? 0) - (b.segmentIndex ?? 0))
    const first = segments[0] as SessionSummary
    const last = segments[segments.length - 1] as SessionSummary
    out.push({
      ...last,
      rootSessionId: first.rootSessionId ?? first.sessionId,
      startedAt: first.startedAt,
      counters: segments.reduce(
        (acc, s) => ({
          bytesIn: acc.bytesIn + s.counters.bytesIn,
          lines: acc.lines + s.counters.lines,
          commands: acc.commands + s.counters.commands,
        }),
        { bytesIn: 0, lines: 0, commands: 0 },
      ),
    })
  }
  return out.sort((a, b) => b.startedAt - a.startedAt)
}

/** 读取一个逻辑会话的完整内容：沿续接链拼接各段，行号连续、回放插入重连分隔符。 */
async function readChainSession(index: FileSessionIndex, sessionId: string): Promise<SessionContent | undefined> {
  const all = await index.list()
  const target = all.find((s) => s.sessionId === sessionId)
  if (target === undefined) return undefined
  const root = target.rootSessionId ?? target.sessionId
  const chain = all
    .filter((s) => (s.rootSessionId ?? s.sessionId) === root)
    .sort((a, b) => a.startedAt - b.startedAt || (a.segmentIndex ?? 0) - (b.segmentIndex ?? 0))
  const contents: SessionContent[] = []
  for (const seg of chain) {
    const content = await readSessionContent(seg.dir)
    if (content !== undefined) contents.push(content)
  }
  if (contents.length === 0) return undefined
  if (contents.length === 1) return contents[0]
  const rootStart = Math.min(...contents.map((c) => c.meta.startedAt))
  const lines: SessionContent['lines'] = []
  const cast: SessionContent['cast'] = []
  let lineOffset = 0
  for (let i = 0; i < contents.length; i++) {
    const content = contents[i] as SessionContent
    let maxN = 0
    for (const line of content.lines) {
      lines.push({ ...line, n: lineOffset + line.n })
      if (line.n > maxN) maxN = line.n
    }
    lineOffset += maxN
    const base = Math.max(0, (content.meta.startedAt - rootStart) / 1000)
    if (i > 0) cast.push({ t: base, data: '\r\n\x1b[2m── 已重新连接 ──\x1b[0m\r\n' })
    for (const ev of content.cast) cast.push({ t: base + ev.t, data: ev.data })
  }
  const last = contents[contents.length - 1] as SessionContent
  const meta: SessionMeta = {
    ...last.meta,
    startedAt: rootStart,
    rootSessionId: root,
    counters: contents.reduce(
      (acc, c) => ({
        bytesIn: acc.bytesIn + c.meta.counters.bytesIn,
        lines: acc.lines + c.meta.counters.lines,
        commands: acc.commands + c.meta.counters.commands,
      }),
      { bytesIn: 0, lines: 0, commands: 0 },
    ),
  }
  if (last.meta.endedAt === undefined) delete meta.endedAt
  if (last.meta.closeReason === undefined) delete meta.closeReason
  return { meta, lines, cast }
}

/**
 * IPC 实现：把渲染层的请求翻译成会话动作。
 *
 * 这里只做编排，不含业务逻辑：所有设备写入都经 `DeviceSession`→`CommandExecutor`，
 * 保证审计与事件流不会因为"走了另一条路"而漏记。
 */
export function createHandlers(deps: HandlerDeps): CotermApi & { agent: AgentBridge; windowInfo(sessionId: string): TerminalWindowInfo | undefined } {
  const sessions = new Map<string, DeviceSession>()
  /** 已连接终端窗口的展示信息（标题可重复，windowId 唯一用于 AI/MCP 标识）。 */
  const windowInfoById = new Map<string, TerminalWindowInfo>()
  const sessionDirOf = new Map<string, string>()
  const pastes = new Map<string, PasteController>()
  const fileCache = new Map<string, SftpSession>()
  const fileConns = new Map<string, FileTransfer>()
  const pickUploadFiles = async (): Promise<string[] | undefined> => {
    if (deps.pickOpenPaths !== undefined) return deps.pickOpenPaths()
    if (deps.pickOpenPath !== undefined) {
      const p = await deps.pickOpenPath()
      return p === undefined ? undefined : [p]
    }
    return undefined
  }
  const fileTransferOf = (connId: string): FileTransfer => {
    const t = fileConns.get(connId)
    if (t === undefined) throw new Error('文件连接不存在或已关闭')
    return t
  }
  const sftpOf = async (sessionId: string): Promise<SftpSession> => {
    const cached = fileCache.get(sessionId)
    if (cached !== undefined) return cached
    const session = sessions.get(sessionId)
    if (session === undefined) throw new Error('会话不存在')
    const sftp = await session.openSftp()
    if (sftp === undefined) throw new Error('该会话不支持文件传输（仅 SSH）')
    fileCache.set(sessionId, sftp)
    return sftp
  }
  const dataDirOf = (): string => deps.dataDir ?? process.env['COTERM_DATA_DIR'] ?? join(homedir(), '.coterm')
  const sessionsBaseDir = (): string => deps.sessionsDir ?? dataDirOf()
  const codec: SecretCodec = deps.secretCodec ?? plainCodec
  const store = (): SessionStore => new SessionStore(sessionFileIn(dataDirOf()), codec)
  const profile = deps.profile
  if (profile === undefined) throw new Error('createHandlers 需要 profile')
  const metrics = deps.metrics ?? undefined
  const factory: TransportFactory =
    deps.createTransport ??
    ((o) =>
      (o.protocol === 'ssh'
        ? new SshTransport({ bus: o.bus, allowLegacyAlgorithms: o.allowLegacyAlgorithms === true, sessionId: o.sessionId })
        : o.protocol === 'serial'
          ? new SerialTransport({ bus: o.bus, ...(o.sessionId === undefined ? {} : { sessionId: o.sessionId }) })
          : o.protocol === 'local'
            ? new LocalShellTransport({
                ...(o.shell === undefined || o.shell === '' ? {} : { shell: o.shell }),
                ...(o.cwd === undefined || o.cwd === '' ? {} : { cwd: o.cwd }),
              })
            : new TelnetTransport({ bus: o.bus, profile: o.profile, sessionId: o.sessionId })) as unknown as TransportLike)

  function requirePreflight(): void {
    const r = deps.preflight?.()
    if (r === undefined || r.ok) return
    if (r.glibcTooOld) throw new Error('当前系统的 glibc 版本过低（需要 2.28 及以上），无法启动终端组件')
    throw new Error(`缺少系统依赖库：${r.missing.join('、')}。请安装后再试`)
  }

  const windowTitleOf = (req: ConnectRequest, savedName?: string): string => {
    const explicit = req.title?.trim()
    if (explicit !== undefined && explicit !== '') return explicit
    if (savedName !== undefined && savedName !== '') return savedName
    if (req.protocol === 'local') return '本地终端'
    return `${req.user}@${req.host}:${req.port}`
  }
  const registerWindow = (sessionId: string, req: ConnectRequest, title: string): TerminalWindowInfo => {
    const info: TerminalWindowInfo = {
      sessionId,
      windowId: windowIdOf(sessionId),
      title,
      ...(req.deviceId === undefined || req.deviceId === '' ? {} : { deviceId: req.deviceId }),
      protocol: req.protocol,
      host: req.host,
      port: req.port,
      user: req.user,
    }
    windowInfoById.set(sessionId, info)
    return info
  }

  const api: CotermApi = {
    async connect(input: ConnectRequest): Promise<{ sessionId: string; profileId: string; sessionDir?: string }> {
      requirePreflight()
      // 按会话库连接：参数与密码以库为准（密码在主进程解密，渲染层拿不到明文）。
      // 旧实现在这里漏掉了这段，导致 sessionId 被忽略、密码为空 → 登录超时。
      let req = input
      let savedName: string | undefined
      if (input.sessionId !== undefined && input.sessionId !== '') {
        const rec = await store().get(input.sessionId)
        if (rec === undefined) throw new Error('会话不存在或已被删除，请在列表中重新创建')
        if (rec.name !== '') savedName = rec.name
        const saved = await store().passwordOf(rec.id)
        req = {
          ...input,
          deviceId: rec.id,
          protocol: rec.protocol,
          host: rec.host,
          port: rec.port,
          user: rec.user,
          password: saved ?? input.password,
          backspace: rec.options.backspace,
          trustHostKey: rec.options.trustHostKey,
          allowLegacyAlgorithms: rec.options.allowLegacy,
          charset: rec.options.charset,
          ...(rec.options.privateKeyPath === undefined ? {} : { privateKeyPath: rec.options.privateKeyPath }),
          ...(rec.options.localShell === undefined || rec.options.localShell === '' ? {} : { shell: rec.options.localShell }),
          ...(rec.options.localCwd === undefined || rec.options.localCwd === '' ? {} : { cwd: rec.options.localCwd }),
          ...(rec.rememberPassword && saved === undefined ? {} : {}),
        }
      }
      // 未指定档案时先用通用档案完成登录，拿到 banner 再识别厂牌
      const initial = profileById(req.profileId) ?? genericTelnet
      const sessionId = randomUUID()
      const transport = factory({
        bus: deps.bus,
        profile,
        protocol: req.protocol,
        allowLegacyAlgorithms: req.allowLegacyAlgorithms === true,
        sessionId,
        ...(req.shell === undefined || req.shell === '' ? {} : { shell: req.shell }),
        ...(req.cwd === undefined || req.cwd === '' ? {} : { cwd: req.cwd }),
      })
      const dataDir = deps.sessionsDir ?? dataDirOf()
      let chainMeta: { continuedFrom: string; rootSessionId: string; segmentIndex: number } | undefined
      if (req.continuedFrom !== undefined && req.continuedFrom !== '') {
        let prev: SessionMeta | undefined
        const prevDir = sessionDirOf.get(req.continuedFrom)
        if (prevDir !== undefined) prev = await readMeta(prevDir)
        if (prev === undefined) {
          const found = await new FileSessionIndex(dataDir).find(req.continuedFrom)
          if (found !== undefined) prev = await readMeta(found.dir)
        }
        if (prev !== undefined) {
          chainMeta = {
            continuedFrom: req.continuedFrom,
            rootSessionId: prev.rootSessionId ?? prev.sessionId,
            segmentIndex: (prev.segmentIndex ?? 0) + 1,
          }
        }
      }
      let recorder: SessionRecorder | undefined
      try {
        recorder = new SessionRecorder({
          baseDir: dataDir,
          meta: {
            sessionId,
            deviceId: req.deviceId,
            protocol: req.protocol,
            host: req.host,
            port: req.port,
            user: req.user,
            startedAt: Date.now(),
            ...(chainMeta === undefined ? {} : chainMeta),
            counters: { bytesIn: 0, lines: 0, commands: 0 },
          },
        })
        await recorder.start()
      } catch {
        // 落盘不可用（目录只读等）不能阻断连接，只降级为"不记录"
        recorder = undefined
      }
      const session = new DeviceSession({
        id: sessionId,
        ...(recorder === undefined ? {} : { recorder }),
        ...(deps.highlighter === undefined ? {} : { highlighter: deps.highlighter }),
        ...(req.backspace === undefined ? {} : { backspace: req.backspace }),
        transport,
        profile: initial,
        bus: deps.bus,
        // metrics 可选：没有时用一个不记录的实例，避免到处判空
        metrics: metrics ?? new (class {
          inc(): void {}
          observe(): void {}
        })() as never,
        ...(req.cols === undefined ? {} : { cols: req.cols }),
        ...(req.charset === undefined ? {} : { charset: req.charset }),
        // SSH 连的是真实 shell：原样透传按键；telnet 连的是网络设备：走设备语义映射
        inputMode: req.protocol === 'ssh' || req.protocol === 'local' ? 'raw' : 'device',
        sendArrows: req.sendArrows !== false,
        ...(deps.now === undefined ? {} : { now: deps.now }),
      })
      sessions.set(session.id, session)
      if (deps.sink !== undefined) {
        const sink = deps.sink
        session.onLines((lines) => sink.lines(session.id, lines))
        session.onData((chunk) => sink.data(session.id, chunk))
        session.onState((state) => sink.state(session.id, state))
        session.onStale((idleMs) => sink.stale?.(session.id, idleMs))
        session.onPartial((text, spans) => sink.partial?.(session.id, text, spans))
      }
      // SSH 私钥认证：主进程读取私钥文件（渲染层不接触私钥内容）
      let privateKey: Buffer | undefined
      if (req.protocol === 'ssh' && req.privateKeyPath !== undefined && req.privateKeyPath !== '') {
        try {
          privateKey = await readFile(req.privateKeyPath)
        } catch (err) {
          sessions.delete(session.id)
          windowInfoById.delete(session.id)
          await session.dispose()
          throw new Error(`读取私钥失败：${(err as Error).message}`)
        }
      }
      try {
        await session.start({
          host: req.host,
          port: req.port,
          user: req.user,
          password: req.password,
          ...(privateKey === undefined ? {} : { privateKey }),
          ...(req.passphrase === undefined ? {} : { passphrase: req.passphrase }),
          ...(req.trustHostKey === undefined ? {} : { trustHostKey: req.trustHostKey }),
        })
      } catch (err) {
        sessions.delete(session.id)
        windowInfoById.delete(session.id)
        await session.dispose()
        throw err
      }
      registerWindow(session.id, req, windowTitleOf(req, savedName))
      // 不自动向设备发送任何终端命令（不做分页关闭/时钟/宽度探测）；连接后只做被动识别与用户输入
      deps.bus.emit({
        type: 'session.started',
        traceId: session.id,
        sessionId: session.id,
        deviceId: req.deviceId,
        protocol: req.protocol,
        ...(req.host === undefined || req.host === '' ? {} : { host: req.host }),
        ...(req.port === undefined || req.port === 0 ? {} : { port: req.port }),
        ...(req.user === undefined || req.user === '' ? {} : { user: req.user }),
        t: Date.now(),
      })
      // 连接成功：写入会话库的"记忆"（次数/时间）
      void store().markConnected(req.deviceId).catch(() => undefined)
      if (recorder !== undefined) sessionDirOf.set(session.id, recorder.dir)
      pastes.set(session.id, new PasteController(session.commandExecutor))
      return { sessionId: session.id, profileId: session.deviceProfile.id, sessionDir: recorder?.dir }
    },

    write(sessionId: string, data: string): void {
      sessions.get(sessionId)?.write(data)
    },

    async resize(sessionId: string, cols: number, rows: number): Promise<void> {
      await sessions.get(sessionId)?.resize(cols, rows)
    },

    setSessionPaused(sessionId: string, paused: boolean): void {
      sessions.get(sessionId)?.setPaused(paused)
    },

    async disconnect(sessionId: string): Promise<void> {
      const session = sessions.get(sessionId)
      if (session === undefined) return
      sessions.delete(sessionId)
      windowInfoById.delete(sessionId)
      fileCache.get(sessionId)?.close()
      fileCache.delete(sessionId)
      deps.bus.emit({ type: 'session.closed', traceId: sessionId, sessionId, reason: 'user', t: Date.now() })
      await session.dispose('user')
    },

    async readSession(sessionId: string): Promise<SessionContent | undefined> {
      return readChainSession(new FileSessionIndex(sessionsBaseDir()), sessionId)
    },

    async probe(host: string, port: number): Promise<Awaited<ReturnType<typeof probeTcp>>> {
      return probeTcp(host, port)
    },

    async diagnose(host: string, currentPort?: number): Promise<Awaited<ReturnType<typeof diagnosePorts>>> {
      return diagnosePorts(host, { currentPort })
    },

    /** 连接失败时把 errno 翻译成"是什么 + 该改哪里"。 */
    explainConnect(error: string, target: { host: string; port: number; protocol: string }) {
      return explainConnectError(new Error(error), target)
    },

    async listDevices(): Promise<Session[]> {
      return store().list()
    },

    async saveDevice(input: SessionInput): Promise<{ session: Session; warnings: string[] }> {
      const v = validateSession({ name: input.name, host: input.host, port: input.port, user: input.user, protocol: input.protocol })
      if (Object.keys(v.errors).length > 0) {
        throw new Error(`会话参数不合法：${Object.values(v.errors).join('；')}`)
      }
      const session = await store().save(input)
      return { session, warnings: v.warnings }
    },

    async deleteDevice(id: string): Promise<boolean> {
      return store().remove(id)
    },

    async reorderDevices(orderedIds: string[]): Promise<void> {
      await store().reorder(orderedIds)
    },

    async duplicateDevice(id: string): Promise<Session | undefined> {
      return store().duplicate(id)
    },

    async importDevices(json: string): Promise<{ imported: number; skipped: number }> {
      return store().importJson(json)
    },

    async exportDevices(): Promise<{ path: string; json: string }> {
      const path = join(dataDirOf(), 'exports', `sessions-${Date.now()}.json`)
      return { path, json: await store().exportTo(path) }
    },

    async sessionsDir(): Promise<string> {
      return deps.sessionsDir ?? dataDirOf()
    },

    async setSessionsDir(dir: string): Promise<void> {
      deps.sessionsDir = dir
    },

    async sessionDir(sessionId: string): Promise<string | undefined> {
      return sessionDirOf.get(sessionId)
    },

    async paste(sessionId: string, text: string): Promise<void> {
      const controller = pastes.get(sessionId)
      if (controller === undefined) return
      controller.start(text)
    },

    async pasteProgress(sessionId: string): Promise<{ sent: number; total: number } | undefined> {
      return pastes.get(sessionId)?.progress
    },

    async cancelPaste(sessionId: string): Promise<void> {
      pastes.get(sessionId)?.cancel()
    },

    async listRules(): Promise<Array<{ pattern: string; remark?: string }>> {
      // 规则由插件提供；这里直接读插件规则文件，供"规则"面板展示
      const { readFile } = await import('node:fs/promises')
      const candidates = [
        join(process.cwd(), 'plugins/highlighter-rules/rules.json'),
        join(__dirname, 'plugins/highlighter-rules/rules.json'),
      ]
      for (const path of candidates) {
        try {
          const raw = await readFile(path, 'utf8')
          return JSON.parse(raw) as Array<{ pattern: string; remark?: string }>
        } catch {
          continue
        }
      }
      return []
    },

    async deleteSession(sessionId: string): Promise<boolean> {
      const dataDir = deps.dataDir ?? process.env['COTERM_DATA_DIR'] ?? join(homedir(), '.coterm')
      return new FileSessionIndex(dataDir).delete(sessionId)
    },

    async fileList(sessionId: string, dir: string): Promise<FileEntry[]> {
      const list = await (await sftpOf(sessionId)).list(dir)
      deps.bus.emit({ type: 'file.list', traceId: sessionId, sessionId, dir, count: list.length, t: Date.now() })
      return list
    },

    async fileStat(sessionId: string, path: string): Promise<FileEntry> {
      return (await sftpOf(sessionId)).stat(path)
    },

    async fileDownload(sessionId: string, remote: string): Promise<{ ok: boolean; localPath?: string }> {
      const local = await deps.pickSavePath?.(remote.split('/').pop() ?? 'download')
      if (local === undefined) return { ok: false }
      const sftp = await sftpOf(sessionId)
      const st = await sftp.stat(remote).catch(() => undefined)
      await sftp.download(remote, local, (transferred, total) =>
        deps.progress?.({ sessionId, path: remote, direction: 'download', transferred, total }),
      )
      deps.bus.emit({ type: 'file.download', traceId: sessionId, sessionId, remotePath: remote, bytes: st?.size ?? 0, t: Date.now() })
      return { ok: true, localPath: local }
    },

    async fileUpload(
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
    }> {
      const locals = opts?.files !== undefined ? opts.files : await pickUploadFiles()
      if (locals === undefined || locals.length === 0) return { ok: false }
      const sftp = await sftpOf(sessionId)
      const targets = locals.map((local) => {
        const name = local.split('/').pop() ?? 'upload'
        const remote =
          opts?.remotePath !== undefined && locals.length === 1
            ? opts.remotePath
            : remoteDir === '/'
              ? `/${name}`
              : `${remoteDir.replace(/\/+$/, '')}/${name}`
        return { local, remote }
      })
      if (opts?.overwrite !== true) {
        const conflicts: string[] = []
        for (const t of targets) {
          if (await sftp.stat(t.remote).then(() => true).catch(() => false)) conflicts.push(t.remote)
        }
        if (conflicts.length > 0) {
          return { ok: false, needConfirm: true, files: locals, conflicts, localPath: locals[0], remotePathSuggestion: conflicts[0] }
        }
      }
      const uploaded: Array<{ local: string; remote: string }> = []
      for (const t of targets) {
        await sftp.upload(t.local, t.remote, (transferred, total) =>
          deps.progress?.({ sessionId, path: t.remote, direction: 'upload', transferred, total }),
        )
        const st = await sftp.stat(t.remote).catch(() => undefined)
        deps.bus.emit({ type: 'file.upload', traceId: sessionId, sessionId, remotePath: t.remote, bytes: st?.size ?? 0, t: Date.now() })
        uploaded.push(t)
      }
      return { ok: true, uploaded, remotePath: uploaded[0]?.remote }
    },

    async fileDelete(sessionId: string, path: string): Promise<void> {
      await (await sftpOf(sessionId)).remove(path)
      deps.bus.emit({ type: 'file.delete', traceId: sessionId, sessionId, path, t: Date.now() })
    },

    async fileMkdir(sessionId: string, path: string): Promise<void> {
      await (await sftpOf(sessionId)).mkdir(path)
      deps.bus.emit({ type: 'file.mkdir', traceId: sessionId, sessionId, path, t: Date.now() })
    },

    async fileRename(sessionId: string, from: string, to: string): Promise<void> {
      await (await sftpOf(sessionId)).rename(from, to)
      deps.bus.emit({ type: 'file.rename', traceId: sessionId, sessionId, from, to, t: Date.now() })
    },

    async fileConnect(req: FileConnRequest): Promise<{ connId: string }> {
      if (req.protocol !== 'ftp') throw new Error('仅支持 ftp 文件连接')
      let host = req.host
      let port = req.port
      let user = req.user
      let password = req.password
      let secure = req.secure === true
      if (req.sessionId !== undefined && req.sessionId !== '') {
        const rec = await store().get(req.sessionId)
        if (rec !== undefined) {
          host = rec.host
          port = rec.port
          user = rec.user
          password = (await store().passwordOf(rec.id)) ?? password
          secure = rec.options.secure === true
        }
      }
      const transfer = await connectFtp({ host, port, user, password, ...(secure ? { secure: true } : {}) })
      const connId = randomUUID()
      fileConns.set(connId, transfer)
      return { connId }
    },

    async fileConnList(connId: string, dir: string): Promise<FileEntry[]> {
      const list = await fileTransferOf(connId).list(dir)
      deps.bus.emit({ type: 'file.list', traceId: connId, sessionId: connId, dir, count: list.length, t: Date.now() })
      return list
    },

    async fileConnStat(connId: string, path: string): Promise<FileEntry> {
      return fileTransferOf(connId).stat(path)
    },

    async fileConnDownload(connId: string, remote: string): Promise<{ ok: boolean; localPath?: string }> {
      const local = await deps.pickSavePath?.(remote.split('/').pop() ?? 'download')
      if (local === undefined) return { ok: false }
      const t = fileTransferOf(connId)
      const st = await t.stat(remote).catch(() => undefined)
      await t.download(remote, local, (transferred, total) =>
        deps.progress?.({ sessionId: connId, path: remote, direction: 'download', transferred, total }),
      )
      deps.bus.emit({ type: 'file.download', traceId: connId, sessionId: connId, remotePath: remote, bytes: st?.size ?? 0, t: Date.now() })
      return { ok: true, localPath: local }
    },

    async fileConnUpload(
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
    }> {
      const locals = opts?.files !== undefined ? opts.files : await pickUploadFiles()
      if (locals === undefined || locals.length === 0) return { ok: false }
      const t = fileTransferOf(connId)
      const targets = locals.map((local) => {
        const name = local.split('/').pop() ?? 'upload'
        const remote =
          opts?.remotePath !== undefined && locals.length === 1
            ? opts.remotePath
            : remoteDir === '/'
              ? `/${name}`
              : `${remoteDir.replace(/\/+$/, '')}/${name}`
        return { local, remote }
      })
      if (opts?.overwrite !== true) {
        const conflicts: string[] = []
        for (const x of targets) {
          if (await t.stat(x.remote).then(() => true).catch(() => false)) conflicts.push(x.remote)
        }
        if (conflicts.length > 0) {
          return { ok: false, needConfirm: true, files: locals, conflicts, localPath: locals[0], remotePathSuggestion: conflicts[0] }
        }
      }
      const uploaded: Array<{ local: string; remote: string }> = []
      for (const x of targets) {
        await t.upload(x.local, x.remote, (transferred, total) =>
          deps.progress?.({ sessionId: connId, path: x.remote, direction: 'upload', transferred, total }),
        )
        const st = await t.stat(x.remote).catch(() => undefined)
        deps.bus.emit({ type: 'file.upload', traceId: connId, sessionId: connId, remotePath: x.remote, bytes: st?.size ?? 0, t: Date.now() })
        uploaded.push(x)
      }
      return { ok: true, uploaded, remotePath: uploaded[0]?.remote }
    },

    async fileConnDelete(connId: string, path: string): Promise<void> {
      await fileTransferOf(connId).remove(path)
      deps.bus.emit({ type: 'file.delete', traceId: connId, sessionId: connId, path, t: Date.now() })
    },

    async fileConnMkdir(connId: string, path: string): Promise<void> {
      await fileTransferOf(connId).mkdir(path)
      deps.bus.emit({ type: 'file.mkdir', traceId: connId, sessionId: connId, path, t: Date.now() })
    },

    async fileConnRename(connId: string, from: string, to: string): Promise<void> {
      await fileTransferOf(connId).rename(from, to)
      deps.bus.emit({ type: 'file.rename', traceId: connId, sessionId: connId, from, to, t: Date.now() })
    },

    async fileConnClose(connId: string): Promise<void> {
      fileConns.get(connId)?.close()
      fileConns.delete(connId)
    },

    async disconnectAll(): Promise<void> {
      for (const t of fileConns.values()) t.close()
      fileConns.clear()
      for (const [sessionId, session] of [...sessions.entries()]) {
        sessions.delete(sessionId)
        fileCache.get(sessionId)?.close()
        fileCache.delete(sessionId)
        deps.bus.emit({ type: 'session.closed', traceId: sessionId, sessionId, reason: 'app-quit', t: Date.now() })
        await session.dispose('app-quit')
      }
    },

    async exportReport(sessionIds: string[], title: string): Promise<{ pngPath: string; pdfPath: string }> {
      const dataDir = deps.dataDir ?? process.env['COTERM_DATA_DIR'] ?? join(homedir(), '.coterm')
      const index = new FileSessionIndex(sessionsBaseDir())
      const sections = []
      const seenRoots = new Set<string>()
      for (const id of sessionIds) {
        const content = await readChainSession(index, id)
        if (content === undefined) continue
        const root = content.meta.rootSessionId ?? content.meta.sessionId
        if (seenRoots.has(root)) continue
        seenRoots.add(root)
        sections.push({ title: `${content.meta.deviceId} · ${new Date(content.meta.startedAt).toLocaleString()}`, lines: content.lines })
      }
      if (sections.length === 0) throw new Error('没有可导出的会话')
      const html = renderReportHtml({ title, sections, footer: 'CoTerm 会话报告' })
      const exporter = deps.exportReport ?? (await import('../report/export.js')).exportReport
      const baseName = `report-${Date.now()}`
      return exporter({ html, outDir: join(dataDir, 'reports'), baseName })
    },

    async listSessions(deviceId?: string): Promise<SessionSummary[]> {
      const list = await new FileSessionIndex(sessionsBaseDir()).list(deviceId === undefined ? {} : { deviceId })
      return groupSessionChains(list)
    },

    onData(sessionId: string, cb: (chunk: Uint8Array) => void): () => void {
      return sessions.get(sessionId)?.onData(cb) ?? (() => {})
    },

    onLines(sessionId: string, cb: (lines: TranscriptLine[]) => void): () => void {
      return sessions.get(sessionId)?.onLines(cb) ?? (() => {})
    },

    onStale(sessionId: string, cb: (idleMs: number) => void): () => void {
      return sessions.get(sessionId)?.onStale(cb) ?? (() => {})
    },

    onPartial(sessionId: string, cb: (text: string) => void): () => void {
      return sessions.get(sessionId)?.onPartial(cb) ?? (() => {})
    },

    onState(sessionId: string, cb: (s: TransportState) => void): () => void {
      return sessions.get(sessionId)?.onState(cb) ?? (() => {})
    },
  }

  const notifyExternalSession = (info: ExternalSessionInfo): void => {
    deps.sink?.externalSession?.(info)
  }

  const reportAiOperation = (actor: Actor | undefined, op: string, sessionId: string, windowTitle?: string): void => {
    if (actor?.kind !== 'ai') return
    const title = windowTitle ?? windowInfoById.get(sessionId)?.title
    deps.sink?.aiActivity?.({
      kind: 'operation',
      op,
      intent: normalizeIntent(actor.intent) ?? op,
      ...(actor.name === undefined ? {} : { name: actor.name }),
      sessionId,
      windowId: windowIdOf(sessionId),
      ...(title === undefined ? {} : { windowTitle: title }),
      status: 'ok',
      t: deps.now?.() ?? Date.now(),
    })
  }

  const agent: AgentBridge = {
    async listSessions(): Promise<AgentSessionInfo[]> {
      return [...sessions.values()].map((s) => {
        const info = windowInfoById.get(s.id)
        return {
          sessionId: s.id,
          profileId: s.deviceProfile.id,
          windowId: windowIdOf(s.id),
          ...(info === undefined
            ? {}
            : {
                title: info.title,
                ...(info.deviceId === undefined ? {} : { deviceId: info.deviceId }),
                protocol: info.protocol,
                host: info.host,
                port: info.port,
                user: info.user,
              }),
        }
      })
    },
    async listDevices() {
      return (await store().list()).map((s) => ({
        id: s.id,
        name: s.name,
        group: s.group,
        protocol: s.protocol,
        host: s.host,
        port: s.port,
        user: s.user,
      }))
    },
    async openSession(selector, actor, continuedFrom) {
      const byId = selector.id !== undefined && selector.id !== '' ? selector.id : undefined
      const byName = selector.name !== undefined && selector.name.trim() !== '' ? selector.name.trim() : undefined
      if (byId === undefined && byName === undefined) throw new Error('需要 name 或 deviceId 之一')
      const all = await store().list()
      let rec: Session | undefined
      if (byId !== undefined) rec = all.find((s) => s.id === byId)
      if (rec === undefined && byName !== undefined) {
        let matches = all.filter((s) => s.name === byName || `${s.group}/${s.name}` === byName)
        if (matches.length === 0) matches = all.filter((s) => s.name.toLowerCase() === byName.toLowerCase())
        if (matches.length > 1) {
          throw new Error(`匹配到多个已保存会话：${matches.map((s) => `${s.name}(${s.id})`).join(', ')}，请改用 deviceId`)
        }
        rec = matches[0]
      }
      if (rec === undefined) throw new Error(`未找到已保存会话：${byName ?? byId ?? ''}`)
      if (rec.protocol === 'ftp') throw new Error('FTP 会话不是终端会话，无法作为终端打开')
      const saved = await store().passwordOf(rec.id)
      if (rec.protocol !== 'local' && saved === undefined && rec.options.privateKeyPath === undefined) {
        throw new Error(`已保存会话「${rec.name !== '' ? rec.name : rec.id}」未保存密码或私钥，请先在 CoTerm 中打开并启用记住密码`)
      }
      const title = rec.name !== '' ? rec.name : rec.protocol === 'local' ? '本地终端' : `${rec.user}@${rec.host}:${rec.port}`
      const { sessionId, profileId } = await api.connect({
        deviceId: rec.id,
        sessionId: rec.id,
        title,
        protocol: rec.protocol,
        host: rec.host,
        port: rec.port,
        user: rec.user,
        password: '',
        ...(continuedFrom === undefined || continuedFrom === '' ? {} : { continuedFrom }),
      })
      const windowId = windowIdOf(sessionId)
      const protocol = rec.protocol
      notifyExternalSession({
        sessionId,
        windowId,
        profileId,
        title,
        deviceId: rec.id,
        protocol,
        host: rec.host,
        port: rec.port,
        user: rec.user,
        source: 'agent',
      })
      reportAiOperation(actor, '打开会话', sessionId, title)
      return { sessionId, windowId, profileId, title, deviceId: rec.id, protocol, host: rec.host, port: rec.port, user: rec.user }
    },
    async connect(req, actor) {
      const { sessionId, profileId } = await api.connect(req)
      let savedName: string | undefined
      if (req.sessionId !== undefined && req.sessionId !== '') {
        try {
          const rec = await store().get(req.sessionId)
          if (rec !== undefined && rec.name !== '') savedName = rec.name
        } catch {
          // 会话库读取失败不影响连接结果
        }
      }
      const fallbackTitle =
        req.protocol === 'local'
          ? '本地终端'
          : req.deviceId !== '' && req.deviceId !== req.host
            ? req.deviceId
            : `${req.user}@${req.host}:${req.port}`
      const title = req.title?.trim() !== undefined && req.title?.trim() !== '' ? req.title!.trim() : (savedName ?? fallbackTitle)
      registerWindow(sessionId, req, title)
      notifyExternalSession({
        sessionId,
        windowId: windowIdOf(sessionId),
        profileId,
        title,
        ...(req.sessionId === undefined || req.sessionId === '' ? {} : { deviceId: req.sessionId }),
        protocol: req.protocol,
        host: req.host,
        port: req.port,
        user: req.user,
        source: 'agent',
      })
      reportAiOperation(actor, '连接终端', sessionId, title)
      return { sessionId, profileId, windowId: windowIdOf(sessionId) }
    },
    async sendCommand(sessionId, command, actor, timeoutMs) {
      const session = sessions.get(sessionId)
      if (session === undefined) throw new Error(`会话不存在：${sessionId}`)
      return session.sendCommand(command, { actor, ...(timeoutMs === undefined ? {} : { timeoutMs }) })
    },
    async startCommand(sessionId, command, actor, timeoutMs) {
      const session = sessions.get(sessionId)
      if (session === undefined) throw new Error(`会话不存在：${sessionId}`)
      return session.startCommand(command, { actor, ...(timeoutMs === undefined ? {} : { timeoutMs }) })
    },
    async waitCommand(sessionId, cmdId, timeoutMs) {
      const session = sessions.get(sessionId)
      if (session === undefined) throw new Error(`会话不存在：${sessionId}`)
      return session.waitCommand(cmdId, timeoutMs)
    },
    async cancelCommand(sessionId, cmdId, actor) {
      const session = sessions.get(sessionId)
      if (session === undefined) throw new Error(`会话不存在：${sessionId}`)
      const cancelled = await session.cancelCommand(cmdId)
      if (cancelled) reportAiOperation(actor, '取消命令', sessionId)
      return cancelled
    },
    async readLines(sessionId, sinceN) {
      return sessions.get(sessionId)?.recentLines(sinceN) ?? []
    },
    async resize(sessionId, cols, rows, actor) {
      await api.resize(sessionId, cols, rows)
      reportAiOperation(actor, `调整窗口 ${cols}×${rows}`, sessionId)
    },
    async disconnect(sessionId, actor) {
      const title = windowInfoById.get(sessionId)?.title
      await api.disconnect(sessionId)
      reportAiOperation(actor, '断开终端', sessionId, title)
    },
    resolveApproval(approvalId, decision, actor) {
      for (const session of sessions.values()) {
        if (!session.resolveApproval(approvalId, decision)) continue
        reportAiOperation(actor, decision === 'approve' ? '批准危险命令' : '拒绝危险命令', session.id)
        return true
      }
      return false
    },
    listApprovals(): ApprovalInfo[] {
      const out: ApprovalInfo[] = []
      for (const session of sessions.values()) {
        for (const r of session.listApprovals()) {
          const info = windowInfoById.get(r.sessionId)
          out.push({
            approvalId: r.approvalId,
            sessionId: r.sessionId,
            windowId: windowIdOf(r.sessionId),
            ...(info === undefined ? {} : { windowTitle: info.title }),
            command: r.command,
            actor: r.actor,
            reason: r.reason,
            expiresAt: r.expiresAt,
          })
        }
      }
      return out
    },
  }

  return { ...api, agent, windowInfo: (sessionId: string) => windowInfoById.get(sessionId) }
}
