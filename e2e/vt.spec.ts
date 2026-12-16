import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startFakeZte } from '../packages/test-fixtures/src/fake-zte.js'

/** 新流程：点「+ 新建」→ 填表 → 保存并连接。 */
async function connectViaDialog(
  win: import('@playwright/test').Page,
  opts: { host: string; port: number; user: string; password: string; protocol?: 'telnet' | 'ssh' },
): Promise<void> {
  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  if (opts.protocol === 'ssh') await dlg.getByLabel('协议').selectOption('ssh')
  await dlg.getByLabel('主机').fill(opts.host)
  await dlg.getByLabel('端口').fill(String(opts.port))
  await dlg.getByLabel('用户名').fill(opts.user)
  await dlg.getByLabel('密码', { exact: true }).fill(opts.password)
  await dlg.getByRole('button', { name: '保存并连接' }).click()
}


const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** 读取 xterm 真实缓冲区（屏幕层是 VT 解释结果，DOM 文本不可靠）。 */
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

test('VT 字节流终端：提示符、命令执行、行号时间戳', async () => {
  const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 10 })
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'vt-')) } as Record<string, string>,
  })
  const win = await app.firstWindow()
  await connectViaDialog(win, { host: '127.0.0.1', port: srv.port, user: 'who', password: 'pw' })
  await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20_000 })
  await win.waitForTimeout(800)

  // 登录 banner 必须出现在 VT 缓冲区里（说明原始字节被正确解释）
  await expect.poll(async () => bufferText(win), { timeout: 15_000 }).toContain('Welcome to ZXR10')

  await win.locator('[data-testid="screen"]').click()
  await win.keyboard.type('show clock')
  await win.keyboard.press('Enter')
  await expect.poll(async () => bufferText(win), { timeout: 15_000 }).toContain('16:34:28 UTC')

  // 提示符回到行首（真实终端语义）
  expect(await bufferText(win)).toContain('rp2#')

  // 行号/时间戳侧栏与缓冲区对齐
  const gutter = await win.locator('[data-testid="gutter-cell"]').evaluateAll((els) =>
    els.map((e) => e.getAttribute('data-gutter-n') ?? '').filter((v) => v !== ''),
  )
  expect(gutter.length).toBeGreaterThan(3)
  expect(Number(gutter[0])).toBe(1)

  await app.close()
  await srv.close()
})

test('连接失败必须给出可读结论与建议（而不是裸 errno）', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'con-')) } as Record<string, string>,
  })
  const win = await app.firstWindow()
  await connectViaDialog(win, { host: '127.0.0.1', port: 1, user: 'who', password: 'pw' })
  await expect(win.getByText(/没有服务在监听/)).toBeVisible({ timeout: 20000 })
  await expect(win.getByText(/确认.*端口|端口.*确认/)).toBeVisible({ timeout: 5000 })
  await app.close()
})

test('协议切换会自动带出对应默认端口', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'port-')) } as Record<string, string>,
  })
  const win = await app.firstWindow()
  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  const proto = dlg.getByLabel('协议')
  const port = dlg.getByLabel('端口')
  await port.fill('31018')
  await proto.selectOption('ssh')
  await expect(port).toHaveValue('22')
  // 切回 telnet 时恢复上次用过的端口，不丢用户输入
  await proto.selectOption('telnet')
  await expect(port).toHaveValue('31018')
  await app.close()
})
