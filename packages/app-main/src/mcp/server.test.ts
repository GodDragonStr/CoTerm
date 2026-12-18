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
import { windowIdOf } from '../ipc/contract.js'

/** 无 Electron 依赖的桥：用 EventBus 模拟事件流。 */
function stubBridge(bus: EventBus): AgentBridge {
  let approvals = 0
  let longCmd: { cmdId: string; sessionId: string; command: string } | undefined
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
    async startCommand(sessionId, command, actor) {
      const cmdId = 'cmd-long'
      longCmd = { cmdId, sessionId, command }
      bus.emit({ type: 'command.sent', traceId: cmdId, sessionId, cmdId, command, origin: 'agent', actor, t: 1 })
      return { status: 'running', cmdId, command }
    },
    async waitCommand(sessionId, cmdId) {
      if (longCmd === undefined || cmdId !== longCmd.cmdId || sessionId !== longCmd.sessionId) return undefined
      return {
        cmdId,
        sessionId,
        command: longCmd.command,
        origin: 'agent',
        status: 'ok',
        startedAt: 1,
        elapsedMs: 12,
        lineCount: 1,
        lastLine: 'rp2#',
        output: `OUTPUT: ${longCmd.command}`,
      }
    },
    async cancelCommand(sessionId, cmdId) {
      return longCmd !== undefined && cmdId === longCmd.cmdId && sessionId === longCmd.sessionId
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
  const text = (result as { content: Array<{ text: string }> }).content[0]!.text
  try {
    return JSON.parse(text)
  } catch {
    return { error: text, isError: (result as { isError?: boolean }).isError === true }
  }
}

describe('MCP server 端到端', () => {
  it('无 Bearer token 被拒（401）', async () => {
    dir = await mkdtemp(join(tmpdir(), 'coterm-mcp-'))
    const bus = new EventBus()
    handle = await startMcpServer({ bridge: stubBridge(bus), events: new EventLog(bus), dataDir: dir, token: 'secret' })
    const res = await fetch(handle.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(res.status).toBe(401)
  })

  it('tools/list 暴露基础工具与多窗口批量工具（含并发 send/start/wait/cancel）', async () => {
    const client = await setup()
    const tools = await client.listTools()
    expect(tools.tools.map((t) => t.name).sort()).toEqual(
      [
        'coterm_cancel_command',
        'coterm_cancel_commands',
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
        'coterm_send_commands',
        'coterm_start_command',
        'coterm_start_commands',
        'coterm_wait_command',
        'coterm_wait_commands',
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

  it('start_command / wait_command / cancel_command 支持长任务异步流程', async () => {
    const client = await setup()
    const started = parse(
      await client.callTool({ name: 'coterm_start_command', arguments: { sessionId: 's1', command: 'ping -c 100', timeoutMs: 0 } }),
    ) as { status: string; cmdId: string }
    expect(started).toMatchObject({ status: 'running', cmdId: 'cmd-long' })
    const snap = parse(
      await client.callTool({ name: 'coterm_wait_command', arguments: { sessionId: 's1', cmdId: started.cmdId, timeoutMs: 0 } }),
    ) as { status: string; lineCount: number; output: string }
    expect(snap).toMatchObject({ status: 'ok', lineCount: 1, output: 'OUTPUT: ping -c 100' })
    const cancelled = parse(
      await client.callTool({ name: 'coterm_cancel_command', arguments: { sessionId: 's1', cmdId: started.cmdId } }),
    ) as { ok: boolean }
    expect(cancelled.ok).toBe(true)
  })

  it('批量工具并发操作多个窗口并返回各自 windowId 与独立结果', async () => {
    const client = await setup()
    const sent = parse(
      await client.callTool({ name: 'coterm_send_commands', arguments: { sessionIds: ['s1', 's1'], command: 'show version', concurrency: 2 } }),
    ) as { total: number; ok: number; failed: number; results: Array<{ ok: boolean; windowId: string; result: { status: string } }> }
    expect(sent).toMatchObject({ total: 2, ok: 2, failed: 0 })
    expect(sent.results[0]?.windowId).toBe(windowIdOf('s1'))
    expect(sent.results.every((r) => r.ok && r.result.status === 'ok')).toBe(true)

    const started = parse(
      await client.callTool({ name: 'coterm_start_commands', arguments: { targets: [{ sessionId: 's1' }, { windowId: windowIdOf('s1') }], command: 'ping -c 100', timeoutMs: 0 } }),
    ) as { ok: number; results: Array<{ ok: boolean; windowId: string; result: { cmdId: string } }> }
    expect(started.ok).toBe(2)
    const cmdId = started.results[0]?.result.cmdId
    expect(cmdId).toBeTruthy()
    expect(started.results[1]?.windowId).toBe(windowIdOf('s1'))

    const waited = parse(
      await client.callTool({ name: 'coterm_wait_commands', arguments: { windowIds: [windowIdOf('s1')], cmdId, timeoutMs: 0 } }),
    ) as { ok: number; results: Array<{ ok: boolean; result: { status: string; output: string } }> }
    expect(waited.ok).toBe(1)
    expect(waited.results[0]?.result).toMatchObject({ status: 'ok', output: 'OUTPUT: ping -c 100' })

    const cancelled = parse(
      await client.callTool({
        name: 'coterm_cancel_commands',
        arguments: { targets: [{ sessionId: 's1', cmdId }], intent: '中止长时间巡检' },
      }),
    ) as { ok: number; results: Array<{ intent?: string; ok: boolean; result: { cancelled: boolean } }> }
    expect(cancelled.ok).toBe(1)
    expect(cancelled.results[0]?.result.cancelled).toBe(true)
    expect(cancelled.results[0]?.intent).toBe('中止长时间巡检')
  })

  it('批量工具校验目标、上限与窗口解析错误并逐项返回失败', async () => {
    const client = await setup()
    const missing = parse(await client.callTool({ name: 'coterm_send_commands', arguments: {} })) as { error: string }
    expect(missing.error).toContain('至少提供')
    const unknown = parse(
      await client.callTool({ name: 'coterm_send_commands', arguments: { windowIds: ['missing-window'], command: 'show version' } }),
    ) as { total: number; failed: number; results: Array<{ ok: boolean; error: string }> }
    expect(unknown).toMatchObject({ total: 1, failed: 1 })
    expect(unknown.results[0]?.ok).toBe(false)
    expect(unknown.results[0]?.error).toContain('不存在')
    const mismatch = parse(
      await client.callTool({ name: 'coterm_send_commands', arguments: { targets: [{ sessionId: 's1', windowId: windowIdOf('s2') }, { sessionId: 's1' }], command: 'show version' } }),
    ) as { total: number; ok: number; failed: number; results: Array<{ ok: boolean }> }
    expect(mismatch).toMatchObject({ total: 2, ok: 1, failed: 1 })
  })

  it('send_command 透传并归一化操作意图，缺省时自动生成回退意图', async () => {
    const client = await setup()
    await client.callTool({
      name: 'coterm_send_command',
      arguments: { sessionId: 's1', command: 'show version', agentName: 'opencode', intent: '  意图： 查看\n设备版本  ' },
    })
    await client.callTool({ name: 'coterm_send_command', arguments: { sessionId: 's1', command: 'display clock' } })
    const list = parse(await client.callTool({ name: 'coterm_get_events', arguments: { sinceSeq: 0 } })) as Array<{
      event: { type: string; command?: string; actor?: { kind: string; name?: string; intent?: string } }
    }>
    const sent = list.map((e) => e.event).filter((event) => event.type === 'command.sent')
    expect(sent.find((event) => event.command === 'show version')?.actor).toMatchObject({
      kind: 'ai',
      name: 'opencode',
      intent: '查看设备版本',
    })
    expect(sent.find((event) => event.command === 'display clock')?.actor?.intent).toBe('执行终端命令')
  })

  it('危险命令审批与批量下发均携带各自意图', async () => {
    const client = await setup()
    await client.callTool({
      name: 'coterm_send_command',
      arguments: { sessionId: 's1', command: 'reload', agentName: 'opencode', intent: '重启设备' },
    })
    const events = parse(await client.callTool({ name: 'coterm_get_events', arguments: { sinceSeq: 0 } })) as Array<{
      event: { type: string; actor?: { intent?: string } }
    }>
    expect(events.find((e) => e.event.type === 'command.pending_approval')?.event.actor?.intent).toBe('重启设备')

    const batch = parse(
      await client.callTool({
        name: 'coterm_send_commands',
        arguments: {
          command: 'show version',
          intent: '批量巡检',
          targets: [{ sessionId: 's1', intent: '查看版本' }, { sessionId: 's1' }],
        },
      }),
    ) as { results: Array<{ intent?: string }> }
    expect(batch.results.map((r) => r.intent)).toEqual(['查看版本', '批量巡检'])

    const tools = await client.listTools()
    const resolveTool = tools.tools.find((t) => t.name === 'coterm_resolve_approval')
    const batchTool = tools.tools.find((t) => t.name === 'coterm_send_commands')
    const cancelTool = tools.tools.find((t) => t.name === 'coterm_cancel_commands')
    expect(resolveTool?.inputSchema.properties?.['intent']).toBeTruthy()
    expect(resolveTool?.inputSchema.properties?.['agentName']).toBeTruthy()
    expect(batchTool?.inputSchema.properties?.['intent']).toBeTruthy()
    expect(cancelTool?.inputSchema.properties?.['intent']).toBeTruthy()
    expect(cancelTool?.inputSchema.properties?.['agentName']).toBeTruthy()
  })

  it('危险命令返回 pending_approval', async () => {
    const client = await setup()
    const r = await client.callTool({ name: 'coterm_send_command', arguments: { sessionId: 's1', command: 'reload' } })
    const out = parse(r) as { status: string; approvalId: string }
    expect(out.status).toBe('pending_approval')
    expect(out.approvalId).toBeTruthy()
  })
})
