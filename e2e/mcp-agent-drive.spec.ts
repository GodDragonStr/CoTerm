import { _electron as electron, expect, test } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

function parseToolResult(result: unknown): unknown {
  const text = (result as { content?: Array<{ text?: string }> }).content?.[0]?.text ?? 'null'
  return JSON.parse(text) as unknown
}

test('MCP 实战：Agent 通过 mcp.json 连接并驱动 CoTerm 本地终端', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'coterm-mcp-e2e-'))
  mkdirSync(join(tmp, 'config'), { recursive: true })
  mkdirSync(join(tmp, 'cache'), { recursive: true })
  const dataDir = join(tmp, 'data')
  mkdirSync(dataDir, { recursive: true })
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: tmp,
      XDG_CONFIG_HOME: join(tmp, 'config'),
      XDG_CACHE_HOME: join(tmp, 'cache'),
      COTERM_DATA_DIR: dataDir,
    } as Record<string, string>,
  })
  let client: Client | undefined
  try {
    const win = await app.firstWindow()
    await expect(win.locator('body')).toBeVisible()
    const discoveryFile = join(dataDir, 'mcp.json')
    await expect.poll(() => existsSync(discoveryFile), { timeout: 15_000 }).toBe(true)
    const discovery = JSON.parse(readFileSync(discoveryFile, 'utf8')) as { url: string; token: string }
    expect(discovery.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/)

    const transport = new StreamableHTTPClientTransport(new URL(discovery.url), {
      requestInit: { headers: { Authorization: `Bearer ${discovery.token}` } },
    })
    client = new Client({ name: 'e2e-agent', version: '0.0.0' })
    await client.connect(transport)

    const tools = await client.listTools()
    const names = tools.tools.map((t) => t.name)
    expect(names).toEqual(
      expect.arrayContaining([
        'coterm_connect',
        'coterm_send_command',
        'coterm_read_lines',
        'coterm_get_events',
        'coterm_activity_graph',
        'coterm_activity_swimlanes',
        'coterm_activity_intents',
      ]),
    )

    // Agent 连接一个本地终端并下发命令
    const connected = parseToolResult(await client.callTool({ name: 'coterm_connect', arguments: { protocol: 'local' } })) as {
      sessionId: string
      profileId: string
    }
    expect(connected.sessionId).toBeTruthy()
    const active = parseToolResult(await client.callTool({ name: 'coterm_list_sessions', arguments: {} })) as Array<{ sessionId: string }>
    expect(active.some((s) => s.sessionId === connected.sessionId)).toBe(true)

    const sent = parseToolResult(
      await client.callTool({
        name: 'coterm_send_command',
        arguments: { sessionId: connected.sessionId, command: 'echo MCP_AGENT_OK', agentName: 'e2e-agent', timeoutMs: 15_000 },
      }),
    ) as { status: string; output: string }
    expect(sent.status).toBe('ok')
    expect(sent.output).toContain('MCP_AGENT_OK')

    const lines = parseToolResult(await client.callTool({ name: 'coterm_read_lines', arguments: { sessionId: connected.sessionId, sinceN: 0 } })) as Array<{
      text: string
      actor?: { kind: string }
    }>
    expect(lines.some((l) => l.text.includes('MCP_AGENT_OK'))).toBe(true)

    const events = parseToolResult(await client.callTool({ name: 'coterm_get_events', arguments: { sinceSeq: 0, sessionId: connected.sessionId } })) as Array<{
      seq: number
      event: { type: string; origin?: string; actor?: { kind?: string; name?: string } }
    }>
    const commandEvent = events.find((e) => e.event.type === 'command.sent' && e.event.actor?.name === 'e2e-agent')
    expect(commandEvent?.event.actor?.kind).toBe('ai')
    expect(commandEvent?.event.origin).toBe('agent')

    // 工程活动图谱工具通过 MCP 可查询（含外部来源字段）
    const graph = parseToolResult(await client.callTool({ name: 'coterm_activity_graph', arguments: {} })) as { nodes: unknown[] }
    expect(Array.isArray(graph.nodes)).toBe(true)

    await client.callTool({ name: 'coterm_disconnect', arguments: { sessionId: connected.sessionId } })
  } finally {
    if (client !== undefined) await client.close().catch(() => undefined)
    await app.close()
    rmSync(tmp, { recursive: true, force: true })
  }
})
