import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { startFakeZte } from '../packages/test-fixtures/src/fake-zte.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function parseTool(result: unknown): unknown {
  return JSON.parse((result as { content: Array<{ text: string }> }).content[0]!.text)
}

async function readMcpDiscovery(dataDir: string): Promise<{ url: string; token: string }> {
  const file = join(dataDir, 'mcp.json')
  for (let i = 0; i < 150; i++) {
    try {
      return JSON.parse(await readFile(file, 'utf8')) as { url: string; token: string }
    } catch {
      await new Promise((r) => setTimeout(r, 100))
    }
  }
  throw new Error(`MCP 发现文件未生成：${file}`)
}

async function collectLinesFiles(dir: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (d: string): Promise<void> => {
    let entries
    try {
      entries = await readdir(d, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const p = join(d, e.name)
      if (e.isDirectory()) await walk(p)
      else if (e.name === 'lines.jsonl') out.push(p)
    }
  }
  await walk(dir)
  return out
}

async function bufferText(win: import('@playwright/test').Page): Promise<string> {
  return win.evaluate(() => {
    const t = (window as unknown as { __cotermTerm?: { buffer: { active: { length: number; getLine: (i: number) => { translateToString: (trim?: boolean) => string } | undefined } } } }).__cotermTerm
    if (t === undefined) return ''
    const active = t.buffer.active
    const out: string[] = []
    for (let i = 0; i < active.length; i++) {
      const line = active.getLine(i)
      if (line !== undefined) out.push(line.translateToString(true))
    }
    return out.filter((l) => l !== '').join('\n')
  })
}

/**
 * AI 原生闭环端到端：真实 Electron + 真实 MCP 客户端。
 * 验证：Agent 下发危险命令 → 不立即发送、UI 弹审批卡 → 人类批准 → 命令落地设备
 *      → AI 活动面板可见 → 会话记录持久化 actor=ai。
 */
test('AI 审批闭环：危险命令需人工确认，批准后才下发且全程可见', async () => {
  const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 8 })
  const dataDir = mkdtempSync(join(tmpdir(), 'ai-e2e-'))
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: dataDir,
    } as Record<string, string>,
  })
  const win = await app.firstWindow()

  // 1) 人类先在 UI 里连上假设备
  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('主机').fill('127.0.0.1')
  await dlg.getByLabel('端口').fill(String(srv.port))
  await dlg.getByLabel('用户名').fill('who')
  await dlg.getByLabel('密码', { exact: true }).fill('pw')
  await dlg.getByRole('button', { name: '保存并连接' }).click()
  await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20_000 })
  await expect.poll(async () => bufferText(win), { timeout: 15_000 }).toContain('rp2#')

  // 2) Agent 通过真实 MCP 接入
  const mcp = await readMcpDiscovery(dataDir)
  const transport = new StreamableHTTPClientTransport(new URL(mcp.url), {
    requestInit: { headers: { Authorization: `Bearer ${mcp.token}` } },
  })
  const client = new Client({ name: 'e2e-agent', version: '0.0.0' })
  await client.connect(transport)

  const sessions = parseTool(await client.callTool({ name: 'coterm_list_sessions', arguments: {} })) as Array<{ sessionId: string }>
  expect(sessions.length).toBeGreaterThan(0)
  const sessionId = sessions[0]!.sessionId

  // 3) 下发危险命令 reload：必须挂起审批，不直接发送
  const out = parseTool(
    await client.callTool({
      name: 'coterm_send_command',
      arguments: { sessionId, command: 'reload', agentName: 'e2e-agent', intent: '重启测试设备' },
    }),
  ) as { status: string; approvalId?: string }
  expect(out.status).toBe('pending_approval')
  const approvalId = out.approvalId ?? ''
  expect(approvalId).not.toBe('')

  // UI 自动弹出审批卡并显示操作意图；此时设备尚未收到 reload（终端缓冲区里没有）
  await expect(win.getByTestId('ai-panel')).toBeVisible({ timeout: 10_000 })
  await expect(win.getByTestId(`ai-approval-${approvalId}`)).toBeVisible({ timeout: 10_000 })
  await expect(win.getByTestId(`ai-approval-${approvalId}`)).toContainText('重启测试设备')
  expect(await bufferText(win)).not.toContain('reload')

  // 4) 人类批准 → 命令才下发到设备
  await win.getByTestId(`ai-approve-${approvalId}`).click()
  await expect(win.getByTestId(`ai-approval-${approvalId}`)).toHaveCount(0, { timeout: 10_000 })
  await expect.poll(async () => bufferText(win), { timeout: 15_000 }).toContain('reload')

  // 5) AI 活动面板显示该命令与操作意图
  await expect
    .poll(async () => win.locator('[data-testid="ai-feed-item"]', { hasText: 'reload' }).textContent(), { timeout: 10_000 })
    .toContain('重启测试设备')

  // 6) 会话记录持久化 actor=ai（可回放/沉淀）
  await expect
    .poll(
      async () => {
        const files = await collectLinesFiles(dataDir)
        let text = ''
        for (const f of files) text += await readFile(f, 'utf8')
        return text.includes('"actor":{"kind":"ai"')
      },
      { timeout: 10_000 },
    )
    .toBe(true)

  await client.close()
  await app.close()
  await srv.close()
})
