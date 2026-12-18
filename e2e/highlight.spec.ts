import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('高亮插件在 xterm 会话中渲染（decoration）', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'hl-')),
    } as Record<string, string>,
  })
  try {
    const win = await app.firstWindow()
    await win.getByTestId('device-new').click()
    const dlg = win.getByTestId('device-editor')
    await dlg.getByLabel('名称').fill('高亮')
    await dlg.getByLabel('协议').selectOption('local')
    await dlg.getByRole('button', { name: '保存并连接' }).click()
    const screen = win.locator('[data-testid="screen"]')
    await expect(screen).toBeVisible({ timeout: 20_000 })
    await expect.poll(async () => screen.innerText(), { timeout: 15_000 }).toMatch(/[$#%]\s*$/)
    await win.waitForTimeout(800)
    await screen.click()
    await win.keyboard.type('echo "Error rp1 10.0.0.1 DOWN"\r')
    await expect.poll(async () => screen.innerText(), { timeout: 10_000 }).toContain('Error rp1 10.0.0.1 DOWN')

    await expect
      .poll(async () => win.evaluate(() => document.querySelectorAll('.xterm-decoration').length), { timeout: 10_000 })
      .toBeGreaterThan(0)
    await expect(win.locator('[data-testid="trajectory-toggle"]')).toBeVisible()

    // 快速刷屏：大量匹配行输出后，高亮仍持续生效（不低于一定数量）
    await win.keyboard.type('for i in $(seq 1 200); do echo "Error FAST_$i rp1 10.0.0.1 DOWN"; done\r')
    await expect.poll(async () => screen.innerText(), { timeout: 15_000 }).toContain('FAST_200')
    await expect
      .poll(async () => win.evaluate(() => document.querySelectorAll('.xterm-decoration').length), { timeout: 10_000 })
      .toBeGreaterThan(10)

    // 插件标签页：禁用高亮 → 回到终端无装饰；重新启用 → 装饰恢复
    const decoCount = async (): Promise<number> => win.evaluate(() => document.querySelectorAll('.xterm-decoration').length)
    await win.getByTestId('status-rules').click()
    await expect(win.getByTestId('plugin-panel')).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('plugin-toggle-highlighter-rules').click()
    await expect.poll(async () => win.getByTestId('plugin-row').innerText(), { timeout: 10_000 }).toContain('已禁用')
    await win.getByTestId('tab').nth(0).click()
    await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 10_000 })
    await win.waitForTimeout(500)
    await expect.poll(decoCount, { timeout: 10_000 }).toBe(0)
    await win.getByTestId('status-rules').click()
    await expect(win.getByTestId('plugin-panel')).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('plugin-toggle-highlighter-rules').click()
    await expect.poll(async () => win.getByTestId('plugin-row').innerText(), { timeout: 10_000 }).toContain('运行中')
    await win.getByTestId('tab').nth(0).click()
    await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 10_000 })
    await expect.poll(decoCount, { timeout: 10_000 }).toBeGreaterThan(0)
  } finally {
    await app.close()
  }
})
