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

test('Agent 打开已保存会话：MCP 秒开并在 CoTerm 窗口实时显示 AI 操作', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'coterm-mcp-open-'))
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
      COTERM_DISABLE_PLUGINS: '1',
    } as Record<string, string>,
  })
  let client: Client | undefined
  try {
    const win = await app.firstWindow()
    await win.setViewportSize({ width: 1000, height: 700 })
    await expect(win.getByTestId('device-new')).toBeVisible({ timeout: 15_000 })

    // 通过会话库 API 保存一个本地终端会话“61”（不先打开它）
    const saved = await win.evaluate(async () => {
      const api = (window as unknown as { coterm: { saveDevice: (x: unknown) => Promise<{ session: { id: string } }> } }).coterm
      return await api.saveDevice({
        name: '61',
        group: '团队机架',
        protocol: 'local',
        host: '',
        port: 0,
        user: '',
        rememberPassword: false,
        options: { backspace: 'bs', sendArrows: true, trustHostKey: false, allowLegacy: false, charset: 'utf-8' },
      })
    })
    expect(saved.session.id).toBeTruthy()

    await win.evaluate(async () => {
      const api = (window as unknown as { coterm: { saveDevice: (x: unknown) => Promise<{ session: { id: string } }> } }).coterm
      await api.saveDevice({
        name: '62',
        group: '团队机架',
        protocol: 'local',
        host: '',
        port: 0,
        user: '',
        rememberPassword: false,
        options: { backspace: 'bs', sendArrows: true, trustHostKey: false, allowLegacy: false, charset: 'utf-8' },
      })
    })

    const discoveryFile = join(dataDir, 'mcp.json')
    await expect.poll(() => existsSync(discoveryFile), { timeout: 15_000 }).toBe(true)
    const discovery = JSON.parse(readFileSync(discoveryFile, 'utf8')) as { url: string; token: string }
    const transport = new StreamableHTTPClientTransport(new URL(discovery.url), {
      requestInit: { headers: { Authorization: `Bearer ${discovery.token}` } },
    })
    client = new Client({ name: 'open-session-agent', version: '0.0.0' })
    await client.connect(transport)

    const devices = parseToolResult(await client.callTool({ name: 'coterm_list_devices', arguments: {} })) as Array<{
      id: string
      name: string
    }>
    expect(devices.some((d) => d.name === '61')).toBe(true)

    const startedAt = Date.now()
    const opened = parseToolResult(await client.callTool({ name: 'coterm_open_session', arguments: { name: '61' } })) as {
      sessionId: string
      title: string
      deviceId: string
    }
    expect(opened.title).toBe('61')
    expect(opened.deviceId).toBe(saved.session.id)
    expect(opened.sessionId).toBeTruthy()
    console.log(`[open_session] ${Date.now() - startedAt} ms`)
    expect(Date.now() - startedAt).toBeLessThan(5000)

    // CoTerm 窗口出现会话 61 的实时终端标签页（复用空白初始标签或新开标签）
    const activeTab = win.locator('[data-testid="tab"][data-active="1"]')
    await expect.poll(async () => activeTab.innerText(), { timeout: 10_000 }).toContain('61')
    const screen = win.locator('[data-testid="screen"]').last()
    await expect(screen).toBeVisible({ timeout: 10_000 })
    await expect.poll(async () => screen.innerText(), { timeout: 15_000 }).toMatch(/[$#%]\s*$/)

    // Agent 下发的命令必须实时反映在人类可见的终端窗口里
    await client.callTool({
      name: 'coterm_send_command',
      arguments: { sessionId: opened.sessionId, command: 'echo UI_SYNC_OK', agentName: 'open-session-agent', timeoutMs: 15_000 },
    })
    await expect.poll(async () => screen.innerText(), { timeout: 10_000 }).toContain('UI_SYNC_OK')

    const batchStartedAt = Date.now()
    const batch = parseToolResult(
      await client.callTool({ name: 'coterm_open_sessions', arguments: { names: ['61', '62'] } }),
    ) as Array<{ ok: boolean; title?: string; sessionId?: string }>
    console.log(`[open_sessions] ${Date.now() - batchStartedAt} ms`)
    expect(Date.now() - batchStartedAt).toBeLessThan(5000)
    expect(batch).toHaveLength(2)
    expect(batch.every((item) => item.ok && item.sessionId)).toBe(true)
    expect(batch.map((item) => item.title)).toEqual(['61', '62'])
  } finally {
    if (client !== undefined) await client.close().catch(() => undefined)
    await app.close()
    rmSync(tmp, { recursive: true, force: true })
  }
})
