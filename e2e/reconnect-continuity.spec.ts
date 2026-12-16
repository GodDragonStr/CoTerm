import { _electron as electron, expect, test } from '@playwright/test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startFakeZte } from '../packages/test-fixtures/src/fake-zte.js'

test('设备掉电重连：旧屏幕内容保留衔接、行号连续、历史合并为一条', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'reconnect-cont-'))
  mkdirSync(join(tmp, 'config'), { recursive: true })
  mkdirSync(join(tmp, 'cache'), { recursive: true })
  const srv = await startFakeZte({ user: 'who', password: 'pw', enablePaging: false, totalLines: 12 })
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
    await dlg.getByLabel('名称').fill('掉电设备')
    await dlg.getByLabel('主机', { exact: true }).fill('127.0.0.1')
    await dlg.getByLabel('端口', { exact: true }).fill(String(srv.port))
    await dlg.getByLabel('用户名', { exact: true }).fill('who')
    await dlg.getByLabel('密码', { exact: true }).fill('pw')
    await dlg.getByRole('button', { name: '保存并连接' }).click()
    const screen = win.locator('[data-testid="screen"]')
    await expect(screen).toBeVisible({ timeout: 20_000 })
    await screen.click()
    await win.keyboard.type('show clock\r')
    await expect.poll(async () => screen.innerText(), { timeout: 10_000 }).toContain('16:34:28')

    const readGutter = () =>
      win.evaluate(() =>
        Array.from(document.querySelectorAll('[data-testid="gutter-cell"]'))
          .map((el) => Number((el as HTMLElement).dataset['gutterN'] ?? '0'))
          .filter((n) => n > 0),
      )
    const beforeNums = await readGutter()
    const beforeLast = Math.max(...beforeNums)

    // 模拟设备服务器掉电：现有 TCP 连接全部被重置
    srv.dropConnections()
    await expect(win.getByTestId('reconnect-banner')).toBeVisible({ timeout: 10_000 })
    // 断开期间原内容仍在
    await expect.poll(async () => screen.innerText(), { timeout: 5_000 }).toContain('16:34:28')

    // 按回车重连到同一设备
    await screen.click()
    await win.keyboard.press('Enter')
    await expect(win.getByTestId('reconnect-banner')).toHaveCount(0, { timeout: 15_000 })
    await expect.poll(async () => screen.innerText(), { timeout: 10_000 }).toContain('已重新连接')
    await expect.poll(async () => screen.innerText(), { timeout: 5_000 }).toContain('16:34:28')

    // 重连后继续操作：新输出追加在下方，行号继续递增
    await screen.click()
    await win.keyboard.type('show clock\r')
    await expect.poll(async () => (await screen.innerText()).split('16:34:28').length - 1, { timeout: 10_000 }).toBeGreaterThanOrEqual(2)
    const afterNums = await readGutter()
    expect(Math.max(...afterNums)).toBeGreaterThan(beforeLast)
    expect(afterNums.every((n, i) => i === 0 || n >= (afterNums[i - 1] ?? 0))).toBe(true)
    expect(srv.connections()).toBeGreaterThanOrEqual(2)

    // 关闭标签后历史会话仍只有一条逻辑会话（旧段+新段合并），行数包含两段内容
    await win.getByTestId('tab-close').click()
    await win.waitForTimeout(500)
    await win.getByTestId('history-refresh').click()
    await expect.poll(async () => win.getByTestId('history-item').count(), { timeout: 10_000 }).toBe(1)
    const itemText = await win.getByTestId('history-item').innerText()
    expect(Number(itemText.match(/(\d+)\s*行/)?.[1] ?? '0')).toBeGreaterThan(beforeNums.length)
  } finally {
    await app.close()
    await srv.close()
    rmSync(tmp, { recursive: true, force: true })
  }
})
