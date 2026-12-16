import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { AgentBridge } from './bridge.js'
import type { EventLog } from './events.js'
import type { TrajectoryService } from '../trajectory.js'
import type { ActivitySourcesService } from '../activity-sources.js'
import type { ActivityOptions } from '../activity.js'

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

  server.registerTool(
    'coterm_list_sessions',
    { description: '列出 CoTerm 当前活动的终端会话' },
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
      },
    },
    async (args) => {
      if ((args.name === undefined || args.name === '') && (args.deviceId === undefined || args.deviceId === '')) {
        return fail('name 或 deviceId 至少提供一个')
      }
      try {
        return ok(
          await bridge.openSession(
            {
              ...(args.name === undefined || args.name === '' ? {} : { name: args.name }),
              ...(args.deviceId === undefined || args.deviceId === '' ? {} : { id: args.deviceId }),
            },
            { kind: 'ai' },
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
      description: '一次并行打开多个已保存会话（names 或 deviceIds），秒级批量打开并在 CoTerm 窗口显示全部实时终端',
      inputSchema: {
        names: z.array(z.string()).max(20).optional(),
        deviceIds: z.array(z.string()).max(20).optional(),
      },
    },
    async (args) => {
      const names = args.names ?? []
      const ids = args.deviceIds ?? []
      if (names.length === 0 && ids.length === 0) return fail('names 或 deviceIds 至少提供一个')
      const targets: Array<{ name?: string; id?: string }> = [
        ...names.map((name) => ({ name })),
        ...ids.map((id) => ({ id })),
      ]
      const results = await Promise.all(
        targets.map(async (target) => {
          try {
            return { ok: true, ...(await bridge.openSession(target, { kind: 'ai' })) }
          } catch (err) {
            return {
              ok: false,
              target: target.name ?? target.id ?? '',
              error: err instanceof Error ? err.message : String(err),
            }
          }
        }),
      )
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
        return ok(await bridge.connect(req, { kind: 'ai' }))
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err))
      }
    },
  )

  server.registerTool(
    'coterm_send_command',
    {
      description: '向会话下发命令并等待提示符；危险命令会挂起为 pending_approval',
      inputSchema: {
        sessionId: z.string(),
        command: z.string(),
        timeoutMs: z.number().int().optional(),
        agentName: z.string().optional(),
      },
    },
    async (args) => {
      const actor = { kind: 'ai' as const, ...(args.agentName === undefined ? {} : { name: args.agentName }) }
      try {
        return ok(await bridge.sendCommand(args.sessionId, args.command, actor, args.timeoutMs))
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err))
      }
    },
  )

  server.registerTool(
    'coterm_read_lines',
    {
      description: '按行号增量读取会话输出（只返回 n > sinceN 的行）',
      inputSchema: { sessionId: z.string(), sinceN: z.number().int().optional() },
    },
    async (args) => ok(await bridge.readLines(args.sessionId, args.sinceN)),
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
      description: '调整终端行列数',
      inputSchema: { sessionId: z.string(), cols: z.number().int(), rows: z.number().int() },
    },
    async (args) => {
      await bridge.resize(args.sessionId, args.cols, args.rows)
      return ok({ ok: true })
    },
  )

  server.registerTool(
    'coterm_disconnect',
    {
      description: '断开一个会话',
      inputSchema: { sessionId: z.string() },
    },
    async (args) => {
      await bridge.disconnect(args.sessionId)
      return ok({ ok: true })
    },
  )

  server.registerTool(
    'coterm_resolve_approval',
    {
      description: '对待审批的危险命令做批准/拒绝',
      inputSchema: { approvalId: z.string(), decision: z.enum(['approve', 'reject']) },
    },
    async (args) => ok({ ok: bridge.resolveApproval(args.approvalId, args.decision) }),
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
