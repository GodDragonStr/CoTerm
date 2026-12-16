import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { EventBus } from '@coterm/core/obs/events'
import { EventLog } from './events.js'
import { startMcpServer, type McpServerHandle } from './server.js'
import type { AgentBridge } from './bridge.js'
import { TrajectoryService } from '../trajectory.js'

/** 无 Electron 依赖的桥：用 EventBus 模拟事件流。 */
function stubBridge(bus: EventBus): AgentBridge {
  let approvals = 0
  return {
    async listSessions() {
      return [{ sessionId: 's1', profileId: 'zte-zxr10' }]
    },
    async listDevices() {
      return [{ id: 'd1', name: '61', group: '团队机架', protocol: 'ssh', host: '10.0.0.61', port: 22, user: 'who' }]
    },
    async openSession(selector) {
      return {
        sessionId: 's-open',
        profileId: 'zte-zxr10',
        title: selector.name ?? selector.id ?? '会话',
        deviceId: selector.id ?? 'd1',
        protocol: 'ssh',
        host: '10.0.0.61',
        port: 22,
        user: 'who',
      }
    },
    async connect() {
      return { sessionId: 's1', profileId: 'zte-zxr10' }
    },
    async sendCommand(sessionId, command, actor) {
      if (command.startsWith('reload')) {
        approvals += 1
        const approvalId = `ap-${approvals}`
        bus.emit({ type: 'command.pending_approval', traceId: approvalId, sessionId, approvalId, command, actor, reason: 'dangerous-command', t: 1 })
        return { status: 'pending_approval', approvalId, command }
      }
      const cmdId = 'cmd-1'
      bus.emit({ type: 'command.sent', traceId: cmdId, sessionId, cmdId, command, origin: 'agent', actor, t: 1 })
      bus.emit({ type: 'command.done', traceId: cmdId, cmdId, ms: 1, timedOut: false })
      return { status: 'ok', cmdId, command, output: `OUTPUT: ${command}` }
    },
    async readLines() {
      return [{ n: 1, t: 1, text: 'hello', raw: 'hello', wrapped: false, kind: 'output', actor: { kind: 'ai' } }]
    },
    async resize() {},
    async disconnect() {},
    resolveApproval() {
      return true
    },
    listApprovals() {
      return []
    },
  }
}

let handle: McpServerHandle | undefined
let dir: string | undefined

afterEach(async () => {
  if (handle !== undefined) await handle.close()
  if (dir !== undefined) await rm(dir, { recursive: true, force: true })
  handle = undefined
  dir = undefined
})

async function setup(trajectory?: TrajectoryService): Promise<Client> {
  dir = await mkdtemp(join(tmpdir(), 'coterm-mcp-'))
  const bus = new EventBus()
  handle = await startMcpServer({
    bridge: stubBridge(bus),
    events: new EventLog(bus),
    dataDir: dir,
    token: 'test-token',
    ...(trajectory === undefined ? {} : { trajectory }),
  })
  const transport = new StreamableHTTPClientTransport(new URL(handle.url), {
    requestInit: { headers: { Authorization: 'Bearer test-token' } },
  })
  const client = new Client({ name: 'test-agent', version: '0.0.0' })
  await client.connect(transport)
  return client
}

function parse(result: unknown): unknown {
  return JSON.parse((result as { content: Array<{ text: string }> }).content[0]!.text)
}

describe('MCP server 端到端', () => {
  it('无 Bearer token 被拒（401）', async () => {
    dir = await mkdtemp(join(tmpdir(), 'coterm-mcp-'))
    const bus = new EventBus()
    handle = await startMcpServer({ bridge: stubBridge(bus), events: new EventLog(bus), dataDir: dir, token: 'secret' })
    const res = await fetch(handle.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(res.status).toBe(401)
  })

  it('tools/list 暴露 12 个基础工具（含已保存会话列表、单个与批量打开）', async () => {
    const client = await setup()
    const tools = await client.listTools()
    expect(tools.tools.map((t) => t.name).sort()).toEqual(
      [
        'coterm_connect',
        'coterm_disconnect',
        'coterm_get_events',
        'coterm_list_approvals',
        'coterm_list_devices',
        'coterm_list_sessions',
        'coterm_open_session',
        'coterm_open_sessions',
        'coterm_read_lines',
        'coterm_resolve_approval',
        'coterm_resize',
        'coterm_send_command',
      ].sort(),
    )
  })

  it('coterm_list_devices / coterm_open_session / coterm_open_sessions 可列出并打开已保存会话', async () => {
    const client = await setup()
    const devices = parse(await client.callTool({ name: 'coterm_list_devices', arguments: {} })) as Array<{ name: string }>
    expect(devices[0]?.name).toBe('61')
    const opened = parse(await client.callTool({ name: 'coterm_open_session', arguments: { name: '61' } })) as {
      sessionId: string
      title: string
    }
    expect(opened.sessionId).toBe('s-open')
    expect(opened.title).toBe('61')
    const batch = parse(await client.callTool({ name: 'coterm_open_sessions', arguments: { names: ['61'] } })) as Array<{
      ok: boolean
      sessionId?: string
    }>
    expect(batch).toHaveLength(1)
    expect(batch[0]?.ok).toBe(true)
    expect(batch[0]?.sessionId).toBe('s-open')
  })

  it('带轨迹时额外暴露工程活动图谱工具（13 个）', async () => {
    const bus = new EventBus()
    const trajectory = new TrajectoryService({ bus })
    const client = await setup(trajectory)
    const tools = await client.listTools()
    expect(tools.tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(['coterm_activity_graph', 'coterm_activity_swimlanes', 'coterm_activity_intents']),
    )
    const r = await client.callTool({ name: 'coterm_activity_intents', arguments: {} })
    expect(Array.isArray(parse(r))).toBe(true)
  })

  it('send_command 返回 ok，事件可按 seq 增量拉取', async () => {
    const client = await setup()
    const r = await client.callTool({ name: 'coterm_send_command', arguments: { sessionId: 's1', command: 'show version', agentName: 'opencode' } })
    const out = parse(r) as { status: string; output: string }
    expect(out.status).toBe('ok')
    expect(out.output).toContain('show version')

    const ev = await client.callTool({ name: 'coterm_get_events', arguments: { sinceSeq: 0 } })
    const list = parse(ev) as Array<{ seq: number; event: { type: string } }>
    expect(list[0]?.seq).toBe(1)
    expect(list.some((e) => e.event.type === 'command.sent')).toBe(true)
  })

  it('危险命令返回 pending_approval', async () => {
    const client = await setup()
    const r = await client.callTool({ name: 'coterm_send_command', arguments: { sessionId: 's1', command: 'reload' } })
    const out = parse(r) as { status: string; approvalId: string }
    expect(out.status).toBe('pending_approval')
    expect(out.approvalId).toBeTruthy()
  })
})
