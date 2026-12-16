import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('历史会话回放也应用高亮插件（decoration）', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'replay-hl-')),
    } as Record<string, string>,
  })
  try {
    const win = await app.firstWindow()
    await win.getByTestId('device-new').click()
    const dlg = win.getByTestId('device-editor')
    await dlg.getByLabel('名称').fill('回放高亮')
    await dlg.getByLabel('协议').selectOption('local')
    await dlg.getByRole('button', { name: '保存并连接' }).click()
    const screen = win.locator('[data-testid="screen"]')
    await expect(screen).toBeVisible({ timeout: 20_000 })
    await expect.poll(async () => screen.innerText(), { timeout: 15_000 }).toMatch(/[$#%]\s*$/)
    await screen.click()
    await win.keyboard.type('echo "Error REPLAY_HL rp1 10.0.0.1 DOWN"\r')
    await expect.poll(async () => screen.innerText(), { timeout: 10_000 }).toContain('REPLAY_HL')
    await win.waitForTimeout(500)

    // 关闭标签结束录制，刷新历史并打开回放
    await win.getByTestId('tab-close').click()
    await win.waitForTimeout(600)
    await win.getByTestId('history-refresh').click()
    const item = win.getByTestId('history-item').first()
    await expect(item).toBeVisible({ timeout: 10_000 })
    await item.click()

    const replay = win.getByTestId('replay-view')
    await expect(replay).toBeVisible({ timeout: 10_000 })
    await expect.poll(async () => replay.locator('.xterm-decoration').count(), { timeout: 15_000 }).toBeGreaterThan(0)
  } finally {
    await app.close()
  }
})
