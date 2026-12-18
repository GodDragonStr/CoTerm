import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { AgentBridge, AgentSessionInfo } from './bridge.js'
import type { EventLog } from './events.js'
import type { TrajectoryService } from '../trajectory.js'
import type { ActivitySourcesService } from '../activity-sources.js'
import type { ActivityOptions } from '../activity.js'
import type { Actor } from '@coterm/core/transcript/types'
import { windowIdOf } from '../ipc/contract.js'
import { resolveIntent } from './intent.js'

const intentSchema = z
  .string()
  .optional()
  .describe('可选：本次操作意图（简短精炼，建议 ≤20 字；超长自动截断；省略时按操作生成）')
const agentNameSchema = z.string().optional().describe('可选：Agent 名称，透传到 AI 活动与轨迹')

function actorOf(args: { agentName?: string; intent?: string }, fallbackIntent: string): Actor {
  return {
    kind: 'ai',
    ...(args.agentName === undefined ? {} : { name: args.agentName }),
    intent: resolveIntent(args.intent, fallbackIntent),
  }
}

/** 单次 MCP 调用批量操作的上限：兼顾“打开/操作尽量多”与主进程连接、渲染层 xterm 内存保护。 */
const MAX_BATCH_TARGETS = 200
const MAX_OPEN_TARGETS = 200
const DEFAULT_BATCH_CONCURRENCY = 8
const MAX_BATCH_CONCURRENCY = 32

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let cursor = 0
  const worker = async (): Promise<void> => {
    while (true) {
      const index = cursor
      cursor += 1
      if (index >= items.length) return
      out[index] = await fn(items[index]!, index)
    }
  }
  const workers = Math.max(1, Math.min(limit, items.length))
  await Promise.all(Array.from({ length: workers }, () => worker()))
  return out
}

function ok(value: unknown): { content: Array<{ type: 'text'; text: string }> } {
  return { content: [{ type: 'text', text: JSON.stringify(value) }] }
}

function fail(message: string): { content: Array<{ type: 'text'; text: string }>; isError: true } {
  return { content: [{ type: 'text', text: message }], isError: true }
}

/**
 * 构建一个 MCP server，把终端能力暴露为工具集（spec §5）。
 * 每个 transport 需要独立的 McpServer 实例（SDK 要求 transport 独占）。
 */
export function buildMcpServer(
  bridge: AgentBridge,
  events: EventLog,
  trajectory?: TrajectoryService,
  activitySources?: ActivitySourcesService,
): McpServer {
  const server = new McpServer({ name: 'coterm', version: '0.1.0' })

  const findSessionByWindowId = (sessions: AgentSessionInfo[], windowId: string): AgentSessionInfo | undefined =>
    sessions.find((s) => s.windowId === windowId || s.sessionId === windowId || windowIdOf(s.sessionId) === windowId)

  const resolveSessionTarget = async (
    sessionId?: string,
    windowId?: string,
    knownSessions?: AgentSessionInfo[],
  ): Promise<string> => {
    const sid = sessionId?.trim() ?? ''
    const wid = windowId?.trim() ?? ''
    if (sid === '' && wid === '') throw new Error('sessionId 或 windowId 至少提供一个')
    if (sid !== '') {
      if (wid !== '' && wid !== sid && wid !== windowIdOf(sid)) throw new Error(`sessionId 与 windowId 不匹配：${sid} / ${wid}`)
      return sid
    }
    const sessions = knownSessions ?? (await bridge.listSessions())
    const found = findSessionByWindowId(sessions, wid)
    if (found === undefined) throw new Error(`窗口不存在或已断开：${wid}`)
    return found.sessionId
  }

  const listSessionInfos = async (): Promise<AgentSessionInfo[]> => {
    try {
      return await bridge.listSessions()
    } catch {
      return []
    }
  }

  type BatchTargetInput = {
    sessionId?: string
    windowId?: string
    command?: string
    timeoutMs?: number
    cmdId?: string
    intent?: string
  }

  const normalizeBatchTargets = (
    args: { targets?: BatchTargetInput[]; sessionIds?: string[]; windowIds?: string[]; cmdId?: string; intent?: string },
    defaultCommand: string | undefined,
    defaultTimeoutMs: number | undefined,
    requireCommand: boolean,
    requireCmdId: boolean,
    defaultCmdId?: string,
    fallbackIntent?: string,
  ): { items: BatchTargetInput[] } | { error: string } => {
    const itemIntent = (raw: string | undefined): { intent?: string } =>
      fallbackIntent === undefined ? {} : { intent: resolveIntent(raw ?? args.intent, fallbackIntent) }
    const items: BatchTargetInput[] = []
    for (const t of args.targets ?? []) {
      items.push({
        ...t,
        ...(t.command === undefined && defaultCommand !== undefined ? { command: defaultCommand } : {}),
        ...(t.timeoutMs === undefined && defaultTimeoutMs !== undefined ? { timeoutMs: defaultTimeoutMs } : {}),
        ...(t.cmdId === undefined && defaultCmdId !== undefined ? { cmdId: defaultCmdId } : {}),
        ...itemIntent(t.intent),
      })
    }
    for (const sid of args.sessionIds ?? []) {
      items.push({
        sessionId: sid,
        ...(defaultCommand !== undefined ? { command: defaultCommand } : {}),
        ...(defaultTimeoutMs !== undefined ? { timeoutMs: defaultTimeoutMs } : {}),
        ...(defaultCmdId !== undefined ? { cmdId: defaultCmdId } : {}),
        ...itemIntent(undefined),
      })
    }
    for (const wid of args.windowIds ?? []) {
      items.push({
        windowId: wid,
        ...(defaultCommand !== undefined ? { command: defaultCommand } : {}),
        ...(defaultTimeoutMs !== undefined ? { timeoutMs: defaultTimeoutMs } : {}),
        ...(defaultCmdId !== undefined ? { cmdId: defaultCmdId } : {}),
        ...itemIntent(undefined),
      })
    }
    if (items.length === 0) return { error: 'targets / sessionIds / windowIds 至少提供一种批量目标' }
    if (items.length > MAX_BATCH_TARGETS) {
      return { error: `单次最多 ${MAX_BATCH_TARGETS} 个目标（收到 ${items.length} 个），请分批调用` }
    }
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]!
      if ((item.sessionId?.trim() ?? '') === '' && (item.windowId?.trim() ?? '') === '') {
        return { error: `第 ${i + 1} 个目标缺少 sessionId 或 windowId` }
      }
      if (requireCommand && (item.command === undefined || item.command.trim() === '')) {
        return { error: `第 ${i + 1} 个目标缺少 command` }
      }
      if (requireCmdId && (item.cmdId === undefined || item.cmdId.trim() === '')) {
        return { error: `第 ${i + 1} 个目标缺少 cmdId` }
      }
    }
    return { items }
  }

  const runBatch = async (
    items: BatchTargetInput[],
    concurrency: number | undefined,
    run: (sessionId: string, item: BatchTargetInput, info: AgentSessionInfo | undefined) => Promise<unknown>,
  ): Promise<unknown> => {
    let sessionsPromise: Promise<AgentSessionInfo[]> | undefined
    const sessionsOnce = (): Promise<AgentSessionInfo[]> => (sessionsPromise ??= listSessionInfos())
    const limit = Math.max(1, Math.min(concurrency ?? DEFAULT_BATCH_CONCURRENCY, MAX_BATCH_CONCURRENCY))
    const results = await mapLimit(items, limit, async (item, index) => {
      const base = {
        index,
        ...(item.sessionId === undefined || item.sessionId === '' ? {} : { sessionId: item.sessionId }),
        ...(item.windowId === undefined || item.windowId === '' ? {} : { windowId: item.windowId }),
        ...(item.command === undefined ? {} : { command: item.command }),
        ...(item.cmdId === undefined ? {} : { cmdId: item.cmdId }),
        ...(item.timeoutMs === undefined ? {} : { timeoutMs: item.timeoutMs }),
        ...(item.intent === undefined ? {} : { intent: item.intent }),
      }
      try {
        const sessions = await sessionsOnce()
        const sid = await resolveSessionTarget(item.sessionId, item.windowId, sessions)
        const info = sessions.find((s) => s.sessionId === sid)
        return {
          ...base,
          sessionId: sid,
          windowId: info?.windowId ?? windowIdOf(sid),
          ...(info?.title === undefined || info.title === '' ? {} : { windowTitle: info.title }),
          ok: true,
          result: await run(sid, item, info),
        }
      } catch (err) {
        return { ...base, ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    })
    const succeeded = results.filter((r) => r.ok).length
    return { total: results.length, ok: succeeded, failed: results.length - succeeded, results }
  }

  const batchTargetSchema = z.object({
    sessionId: z.string().optional(),
    windowId: z.string().optional(),
    command: z.string().optional(),
    timeoutMs: z.number().int().optional(),
    cmdId: z.string().optional(),
  })
  const batchInputSchema = {
    targets: z.array(batchTargetSchema).max(MAX_BATCH_TARGETS).optional(),
    sessionIds: z.array(z.string()).max(MAX_BATCH_TARGETS).optional(),
    windowIds: z.array(z.string()).max(MAX_BATCH_TARGETS).optional(),
    cmdId: z.string().optional(),
    concurrency: z.number().int().min(1).max(MAX_BATCH_CONCURRENCY).optional(),
  }
  const batchCommandInputSchema = {
    ...batchInputSchema,
    targets: z.array(batchTargetSchema.extend({ intent: intentSchema })).max(MAX_BATCH_TARGETS).optional(),
    intent: intentSchema,
  }

  server.registerTool(
    'coterm_list_sessions',
    { description: '列出 CoTerm 当前活动的终端窗口：sessionId / windowId / title / protocol / host / port / user（同名窗口可用 windowId 区分）' },
    async () => ok(await bridge.listSessions()),
  )

  server.registerTool(
    'coterm_list_devices',
    { description: '列出 CoTerm 会话库中已保存的设备和会话（id/name/group/protocol/host/port/user，不含密码）' },
    async () => ok(await bridge.listDevices()),
  )

  server.registerTool(
    'coterm_open_session',
    {
      description: '按名称或 deviceId 打开一个已保存会话（自动使用保存凭据），并在 CoTerm 窗口中显示实时终端供人类观察',
      inputSchema: {
        name: z.string().optional(),
        deviceId: z.string().optional(),
        continuedFrom: z.string().optional(),
        agentName: agentNameSchema,
        intent: intentSchema,
      },
    },
    async (args) => {
      if ((args.name === undefined || args.name === '') && (args.deviceId === undefined || args.deviceId === '')) {
        return fail('name 或 deviceId 至少提供一个')
      }
      const actor = actorOf(args, '打开会话')
      try {
        return ok(
          await bridge.openSession(
            {
              ...(args.name === undefined || args.name === '' ? {} : { name: args.name }),
              ...(args.deviceId === undefined || args.deviceId === '' ? {} : { id: args.deviceId }),
            },
            actor,
            args.continuedFrom,
          ),
        )
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err))
      }
    },
  )

  server.registerTool(
    'coterm_open_sessions',
    {
      description: `一次并行打开多个已保存会话（names 或 deviceIds，单次最多 ${MAX_OPEN_TARGETS} 个），按并发度分批连接并在 CoTerm 窗口显示实时终端；返回每个目标的结果与 windowId`,
      inputSchema: {
        names: z.array(z.string()).max(MAX_OPEN_TARGETS).optional(),
        deviceIds: z.array(z.string()).max(MAX_OPEN_TARGETS).optional(),
        concurrency: z.number().int().min(1).max(MAX_BATCH_CONCURRENCY).optional(),
        agentName: agentNameSchema,
        intent: intentSchema,
      },
    },
    async (args) => {
      const names = args.names ?? []
      const ids = args.deviceIds ?? []
      if (names.length === 0 && ids.length === 0) return fail('names 或 deviceIds 至少提供一个')
      if (names.length + ids.length > MAX_OPEN_TARGETS) {
        return fail(`单次最多打开 ${MAX_OPEN_TARGETS} 个会话（收到 ${names.length + ids.length} 个），请分批调用`)
      }
      const actor = actorOf(args, '批量打开会话')
      const targets: Array<{ name?: string; id?: string }> = [
        ...names.map((name) => ({ name })),
        ...ids.map((id) => ({ id })),
      ]
      const results = await mapLimit(targets, args.concurrency ?? DEFAULT_BATCH_CONCURRENCY, async (target) => {
        try {
          return { ok: true, target: target.name ?? target.id ?? '', ...(await bridge.openSession(target, actor)) }
        } catch (err) {
          return {
            ok: false,
            target: target.name ?? target.id ?? '',
            error: err instanceof Error ? err.message : String(err),
          }
        }
      })
      return ok(results)
    },
  )

  server.registerTool(
    'coterm_connect',
    {
      description: '按连接参数直接连接一台设备并返回 sessionId（已保存会话请用 coterm_open_session）',
      inputSchema: {
        deviceId: z.string().optional(),
        continuedFrom: z.string().optional(),
        protocol: z.enum(['telnet', 'ssh', 'serial', 'local']),
        host: z.string().optional(),
        port: z.number().int().optional(),
        user: z.string().optional(),
        password: z.string().optional(),
        cols: z.number().int().optional(),
        trustHostKey: z.boolean().optional(),
        allowLegacyAlgorithms: z.boolean().optional(),
        charset: z.enum(['utf-8', 'gbk', 'big5']).optional(),
        agentName: agentNameSchema,
        intent: intentSchema,
      },
    },
    async (args) => {
      if (args.protocol !== 'local' && (args.host === undefined || args.port === undefined || args.user === undefined || args.password === undefined)) {
        return fail('host/port/user/password 为 ssh/telnet/serial 必填（local 不需要）')
      }
      const req = {
        deviceId: args.deviceId ?? args.host ?? 'local',
        ...(args.continuedFrom === undefined ? {} : { continuedFrom: args.continuedFrom }),
        protocol: args.protocol,
        host: args.host ?? '',
        port: args.port ?? 0,
        user: args.user ?? '',
        password: args.password ?? '',
        ...(args.cols === undefined ? {} : { cols: args.cols }),
        ...(args.trustHostKey === undefined ? {} : { trustHostKey: args.trustHostKey }),
        ...(args.allowLegacyAlgorithms === undefined ? {} : { allowLegacyAlgorithms: args.allowLegacyAlgorithms }),
        ...(args.charset === undefined ? {} : { charset: args.charset }),
      }
      try {
        return ok(await bridge.connect(req, actorOf(args, '连接终端')))
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err))
      }
    },
  )

  server.registerTool(
    'coterm_send_command',
    {
      description: '向指定终端窗口下发命令并等待提示符；可用 sessionId 或 windowId 指定（同名窗口建议用 coterm_list_sessions 查到的 windowId）；危险命令会挂起为 pending_approval',
      inputSchema: {
        sessionId: z.string().optional(),
        windowId: z.string().optional(),
        command: z.string(),
        timeoutMs: z.number().int().optional(),
        agentName: agentNameSchema,
        intent: intentSchema,
      },
    },
    async (args) => {
      const actor = actorOf(args, '执行终端命令')
      try {
        const target = await resolveSessionTarget(args.sessionId, args.windowId)
        return ok(await bridge.sendCommand(target, args.command, actor, args.timeoutMs))
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err))
      }
    },
  )

  server.registerTool(
    'coterm_start_command',
    {
      description: '异步下发命令并立即返回 cmdId（适合长耗时任务）；支持 sessionId 或 windowId；危险命令仍挂起为 pending_approval；timeoutMs=0 表示不限时',
      inputSchema: {
        sessionId: z.string().optional(),
        windowId: z.string().optional(),
        command: z.string(),
        timeoutMs: z.number().int().optional(),
        agentName: agentNameSchema,
        intent: intentSchema,
      },
    },
    async (args) => {
      const actor = actorOf(args, '后台执行终端命令')
      try {
        const target = await resolveSessionTarget(args.sessionId, args.windowId)
        return ok(await bridge.startCommand(target, args.command, actor, args.timeoutMs))
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err))
      }
    },
  )

  server.registerTool(
    'coterm_wait_command',
    {
      description: '等待异步命令完成或返回当前进度快照（status/elapsedMs/lineCount/lastLine/output）；支持 sessionId 或 windowId；未完成返回 running 可继续轮询，timeoutMs=0 立即取快照',
      inputSchema: {
        sessionId: z.string().optional(),
        windowId: z.string().optional(),
        cmdId: z.string(),
        timeoutMs: z.number().int().optional(),
      },
    },
    async (args) => {
      const timeoutMs = args.timeoutMs === undefined ? 15_000 : Math.min(30_000, Math.max(0, args.timeoutMs))
      try {
        const target = await resolveSessionTarget(args.sessionId, args.windowId)
        const snapshot = await bridge.waitCommand(target, args.cmdId, timeoutMs)
        if (snapshot === undefined) return fail(`未找到命令：${args.cmdId}`)
        return ok(snapshot)
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err))
      }
    },
  )

  server.registerTool(
    'coterm_cancel_command',
    {
      description: '取消运行中/排队中的命令（运行中发送 Ctrl+C 中断，排队中直接移除）；支持 sessionId 或 windowId',
      inputSchema: {
        sessionId: z.string().optional(),
        windowId: z.string().optional(),
        cmdId: z.string(),
        agentName: agentNameSchema,
        intent: intentSchema,
      },
    },
    async (args) => {
      try {
        const target = await resolveSessionTarget(args.sessionId, args.windowId)
        return ok({ ok: await bridge.cancelCommand(target, args.cmdId, actorOf(args, '取消终端命令')) })
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err))
      }
    },
  )

  server.registerTool(
    'coterm_read_lines',
    {
      description: '按行号增量读取会话输出（只返回 n > sinceN 的行）；支持 sessionId 或 windowId',
      inputSchema: { sessionId: z.string().optional(), windowId: z.string().optional(), sinceN: z.number().int().optional() },
    },
    async (args) => {
      try {
        const target = await resolveSessionTarget(args.sessionId, args.windowId)
        return ok(await bridge.readLines(target, args.sinceN))
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err))
      }
    },
  )

  server.registerTool(
    'coterm_get_events',
    {
      description: '按序号增量拉取终端事件（行/命令/错误/断开/审批）',
      inputSchema: { sinceSeq: z.number().int().optional(), sessionId: z.string().optional() },
    },
    async (args) => {
      const all = events.since(args.sinceSeq ?? 0)
      const filtered =
        args.sessionId === undefined
          ? all
          : all.filter((e) => (e.event as { sessionId?: string }).sessionId === args.sessionId)
      return ok(filtered)
    },
  )

  server.registerTool(
    'coterm_resize',
    {
      description: '调整终端行列数；支持 sessionId 或 windowId',
      inputSchema: {
        sessionId: z.string().optional(),
        windowId: z.string().optional(),
        cols: z.number().int(),
        rows: z.number().int(),
        agentName: agentNameSchema,
        intent: intentSchema,
      },
    },
    async (args) => {
      try {
        const target = await resolveSessionTarget(args.sessionId, args.windowId)
        await bridge.resize(target, args.cols, args.rows, actorOf(args, '调整终端窗口'))
        return ok({ ok: true })
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err))
      }
    },
  )

  server.registerTool(
    'coterm_disconnect',
    {
      description: '断开一个会话；支持 sessionId 或 windowId',
      inputSchema: {
        sessionId: z.string().optional(),
        windowId: z.string().optional(),
        agentName: agentNameSchema,
        intent: intentSchema,
      },
    },
    async (args) => {
      try {
        const target = await resolveSessionTarget(args.sessionId, args.windowId)
        await bridge.disconnect(target, actorOf(args, '断开终端会话'))
        return ok({ ok: true })
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err))
      }
    },
  )

  server.registerTool(
    'coterm_send_commands',
    {
      description: `向多个终端窗口并发下发命令并等待各自提示符（单次最多 ${MAX_BATCH_TARGETS} 个目标，并发度默认 ${DEFAULT_BATCH_CONCURRENCY}、最大 ${MAX_BATCH_CONCURRENCY}）；targets 可逐项用 sessionId/windowId 指定窗口与独立 command/timeoutMs，也可用 sessionIds/windowIds 配合顶层 command；返回每个窗口的独立结果，失败互不影响`,
      inputSchema: {
        ...batchCommandInputSchema,
        command: z.string().optional(),
        timeoutMs: z.number().int().optional(),
        agentName: agentNameSchema,
      },
    },
    async (args) => {
      const fallback = '批量发送终端命令'
      const norm = normalizeBatchTargets(args, args.command, args.timeoutMs, true, false, undefined, fallback)
      if ('error' in norm) return fail(norm.error)
      return ok(
        await runBatch(norm.items, args.concurrency, (sid, item) =>
          bridge.sendCommand(sid, item.command!, actorOf({ agentName: args.agentName, intent: item.intent }, fallback), item.timeoutMs),
        ),
      )
    },
  )

  server.registerTool(
    'coterm_start_commands',
    {
      description: `向多个终端窗口并发启动异步命令并立即返回每个窗口的 cmdId（单次最多 ${MAX_BATCH_TARGETS} 个目标，并发度默认 ${DEFAULT_BATCH_CONCURRENCY}、最大 ${MAX_BATCH_CONCURRENCY}）；危险命令挂起为 pending_approval；随后可用 coterm_wait_commands 批量等待`,
      inputSchema: {
        ...batchCommandInputSchema,
        command: z.string().optional(),
        timeoutMs: z.number().int().optional(),
        agentName: agentNameSchema,
      },
    },
    async (args) => {
      const fallback = '批量启动终端命令'
      const norm = normalizeBatchTargets(args, args.command, args.timeoutMs, true, false, undefined, fallback)
      if ('error' in norm) return fail(norm.error)
      return ok(
        await runBatch(norm.items, args.concurrency, (sid, item) =>
          bridge.startCommand(sid, item.command!, actorOf({ agentName: args.agentName, intent: item.intent }, fallback), item.timeoutMs),
        ),
      )
    },
  )

  server.registerTool(
    'coterm_wait_commands',
    {
      description: `并发等待多个窗口的异步命令完成或返回进度快照（单次最多 ${MAX_BATCH_TARGETS} 个目标，并发度默认 ${DEFAULT_BATCH_CONCURRENCY}）；targets 每项含 cmdId 与 sessionId/windowId，timeoutMs 默认 15000、0 立即取快照`,
      inputSchema: {
        ...batchInputSchema,
        timeoutMs: z.number().int().optional(),
      },
    },
    async (args) => {
      const norm = normalizeBatchTargets(args, undefined, args.timeoutMs, false, true, args.cmdId)
      if ('error' in norm) return fail(norm.error)
      return ok(
        await runBatch(norm.items, args.concurrency, async (sid, item) => {
          const timeoutMs = item.timeoutMs === undefined ? 15_000 : Math.min(30_000, Math.max(0, item.timeoutMs))
          const snapshot = await bridge.waitCommand(sid, item.cmdId!, timeoutMs)
          if (snapshot === undefined) throw new Error(`未找到命令：${item.cmdId}`)
          return snapshot
        }),
      )
    },
  )

  server.registerTool(
    'coterm_cancel_commands',
    {
      description: `并发取消多个窗口的异步命令（单次最多 ${MAX_BATCH_TARGETS} 个目标）；targets 每项含 cmdId 与 sessionId/windowId`,
      inputSchema: {
        ...batchInputSchema,
        targets: z.array(batchTargetSchema.extend({ intent: intentSchema })).max(MAX_BATCH_TARGETS).optional(),
        intent: intentSchema,
        agentName: agentNameSchema,
      },
    },
    async (args) => {
      const fallback = '批量取消终端命令'
      const norm = normalizeBatchTargets(args, undefined, undefined, false, true, args.cmdId, fallback)
      if ('error' in norm) return fail(norm.error)
      return ok(
        await runBatch(norm.items, args.concurrency, async (sid, item) => {
          const cancelled = await bridge.cancelCommand(
            sid,
            item.cmdId!,
            actorOf({ agentName: args.agentName, intent: item.intent }, fallback),
          )
          if (!cancelled) throw new Error(`取消失败或命令已结束：${item.cmdId}`)
          return { cancelled: true }
        }),
      )
    },
  )

  server.registerTool(
    'coterm_resolve_approval',
    {
      description: '对待审批的危险命令做批准/拒绝',
      inputSchema: {
        approvalId: z.string(),
        decision: z.enum(['approve', 'reject']),
        agentName: agentNameSchema,
        intent: intentSchema,
      },
    },
    async (args) => {
      const actor = actorOf(args, args.decision === 'approve' ? '批准危险命令' : '拒绝危险命令')
      return ok({ ok: bridge.resolveApproval(args.approvalId, args.decision, actor) })
    },
  )

  server.registerTool(
    'coterm_list_approvals',
    { description: '列出当前待人工确认的命令' },
    async () => ok(bridge.listApprovals()),
  )

  if (trajectory !== undefined) {
    server.registerTool(
      'coterm_get_trajectory',
      {
        description: '按条件拉取终端使用轨迹（会话/命令/审批/文件交互）',
        inputSchema: {
          deviceId: z.string().optional(),
          since: z.number().int().optional(),
          until: z.number().int().optional(),
          q: z.string().optional(),
          kinds: z.array(z.enum(['session.start', 'session.end', 'command', 'command.done', 'approval', 'file'])).optional(),
          limit: z.number().int().optional(),
        },
      },
      async (args) => ok(trajectory.query({ ...args, limit: args.limit ?? 200 })),
    )
    server.registerTool(
      'coterm_search_trajectory',
      { description: '按关键字（命令/路径）搜索轨迹', inputSchema: { q: z.string(), deviceId: z.string().optional(), limit: z.number().int().optional() } },
      async (args) => ok(trajectory.query({ ...args, limit: args.limit ?? 50 })),
    )
    server.registerTool(
      'coterm_summary_trajectory',
      { description: '轨迹摘要：命令/文件路径/错误 Top 与计数', inputSchema: { deviceId: z.string().optional() } },
      async (args) => ok(trajectory.summary(args)),
    )
    const activitySchema = {
      deviceId: z.string().optional(),
      since: z.number().int().optional(),
      until: z.number().int().optional(),
      q: z.string().optional(),
      limit: z.number().int().optional(),
      /** 默认 true：去掉节点 evidence/边 id 等冗余字段，显著降低 Agent 上下文体积；需要原始结构传 false。 */
      compact: z.boolean().optional(),
    }
    const sourceOpts = async (args: { since?: number; until?: number; limit?: number }): Promise<ActivityOptions> => {
      if (activitySources === undefined) return {}
      const collected = await activitySources.collect(args)
      return { external: collected.items, sourceStatus: collected.sources }
    }
    const compactGraph = (graph: ReturnType<TrajectoryService['activityGraph']>): unknown => ({
      nodes: graph.nodes.map((n) => {
        const copy: Record<string, unknown> = { ...n }
        delete copy['evidence']
        return copy
      }),
      edges: graph.edges.map((e) => ({ from: e.from, to: e.to, kind: e.kind, ...(e.label === undefined ? {} : { label: e.label }) })),
      intents: graph.intents,
      timeRange: graph.timeRange,
      ...(graph.sources === undefined ? {} : { sources: graph.sources }),
    })
    server.registerTool(
      'coterm_activity_graph',
      { description: '工程活动图谱：终端会话/命令/文件/审批/意图 + Git/Dagu/PostgreSQL 节点与关系（默认紧凑输出，limit 默认 50；完整结构传 compact:false）', inputSchema: activitySchema },
      async (args) => {
        const { compact = true, ...query } = args
        const q = { ...query, limit: query.limit ?? 50 }
        const graph = trajectory.activityGraph(q, await sourceOpts(q))
        return ok(compact ? compactGraph(graph) : graph)
      },
    )
    server.registerTool(
      'coterm_activity_swimlanes',
      { description: '工程活动泳道：终端会话 + Git 仓库/Dagu DAG/PostgreSQL 数据库多源泳道（limit 默认 50）', inputSchema: activitySchema },
      async (args) => {
        const { compact: _compact, ...query } = args
        void _compact
        const q = { ...query, limit: query.limit ?? 50 }
        return ok(trajectory.activitySwimlanes(q, await sourceOpts(q)))
      },
    )
    server.registerTool(
      'coterm_activity_intents',
      { description: '意图识别：终端操作意图 + 代码提交/工作流执行/数据库活动（limit 默认 100）', inputSchema: activitySchema },
      async (args) => {
        const { compact: _compact, ...query } = args
        void _compact
        const q = { ...query, limit: query.limit ?? 100 }
        return ok(trajectory.activityIntents(q, await sourceOpts(q)))
      },
    )
  }

  return server
}
