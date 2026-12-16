import { _electron as electron, expect, test } from '@playwright/test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startFakeZte } from '../packages/test-fixtures/src/fake-zte.js'

test('窗口清屏：只清本地显示，不断开会话，后续行号继续递增', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'clear-'))
  mkdirSync(join(tmp, 'config'), { recursive: true })
  mkdirSync(join(tmp, 'cache'), { recursive: true })
  const srv = await startFakeZte({ user: 'who', password: 'pw', enablePaging: false, totalLines: 80 })
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: tmp,
      XDG_CONFIG_HOME: join(tmp, 'config'),
      XDG_CACHE_HOME: join(tmp, 'cache'),
      COTERM_DATA_DIR: join(tmp, 'data'),
      COTERM_DISABLE_MCP: '1',
    } as Record<string, string>,
  })
  try {
    const win = await app.firstWindow()
    await win.setViewportSize({ width: 1000, height: 700 })
    await win.getByTestId('device-new').click()
    const dlg = win.getByTestId('device-editor')
    await dlg.getByLabel('主机', { exact: true }).fill('127.0.0.1')
    await dlg.getByLabel('端口', { exact: true }).fill(String(srv.port))
    await dlg.getByLabel('用户名', { exact: true }).fill('who')
    await dlg.getByLabel('密码', { exact: true }).fill('pw')
    await dlg.getByRole('button', { name: '保存并连接' }).click()
    await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20000 })
    await win.locator('[data-testid="screen"]').click()
    await win.keyboard.type('show version\r')
    await expect
      .poll(async () => win.evaluate(() => (window as unknown as { __cotermTerm?: { buffer: { active: { baseY: number } } } }).__cotermTerm?.buffer.active.baseY ?? 0), { timeout: 20000 })
      .toBeGreaterThan(10)

    const readGutter = () =>
      win.evaluate(() =>
        Array.from(document.querySelectorAll('[data-testid="gutter-cell"]'))
          .map((el) => Number((el as HTMLElement).dataset['gutterN'] ?? '0'))
          .filter((n) => n > 0),
      )
    const beforeMax = Math.max(...(await readGutter()))
    expect(beforeMax).toBeGreaterThan(20)

    // 工具栏「清屏」：只清本地缓冲，不重建会话
    await win.getByTestId('pane-clear').click()
    await expect
      .poll(async () =>
        win.evaluate(() => {
          const t = (window as unknown as { __cotermTerm?: { rows: number; buffer: { active: { baseY: number; length: number } } } }).__cotermTerm
          return t === undefined ? -1 : t.buffer.active.baseY === 0 && t.buffer.active.length <= t.rows ? 1 : 0
        }),
      )
      .toBe(1)
    expect(srv.connections()).toBe(1)

    // 清屏后仍可继续交互，行号从原会话继续递增而不是回到 1
    await win.locator('[data-testid="screen"]').click()
    await win.keyboard.type('show clock\r')
    await expect
      .poll(async () =>
        win.evaluate(() => {
          const t = (window as unknown as { __cotermTerm?: { buffer: { active: { length: number; getLine: (y: number) => { translateToString: (trim: boolean) => string } | undefined } } } }).__cotermTerm
          if (t === undefined) return ''
          let text = ''
          for (let y = 0; y < t.buffer.active.length; y++) text += `${t.buffer.active.getLine(y)?.translateToString(true) ?? ''}\n`
          return text
        }),
      )
      .toContain('16:34:28')
    await expect.poll(async () => Math.max(0, ...(await readGutter())), { timeout: 5000 }).toBeGreaterThan(beforeMax)

    // Ctrl+Shift+K 快捷键同样生效
    await win.keyboard.type('show version\r')
    await expect
      .poll(async () => win.evaluate(() => (window as unknown as { __cotermTerm?: { buffer: { active: { baseY: number } } } }).__cotermTerm?.buffer.active.baseY ?? 0), { timeout: 20000 })
      .toBeGreaterThan(10)
    await win.keyboard.press('Control+Shift+K')
    await expect
      .poll(async () => win.evaluate(() => (window as unknown as { __cotermTerm?: { buffer: { active: { baseY: number } } } }).__cotermTerm?.buffer.active.baseY ?? -1))
      .toBe(0)
    expect(srv.connections()).toBe(1)
  } finally {
    await app.close()
    await srv.close()
    rmSync(tmp, { recursive: true, force: true })
  }
})
