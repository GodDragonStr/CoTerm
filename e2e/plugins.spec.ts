import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('插件管理：内置高亮插件可见/可查看规则/可启停，含开发规则', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'plugins-')),
    } as Record<string, string>,
  })
  try {
    const win = await app.firstWindow()
    await win.getByTestId('status-rules').click()
    const panel = win.getByTestId('plugin-panel')
    await expect(panel).toBeVisible({ timeout: 10_000 })
    await expect.poll(async () => win.getByTestId('plugin-row').count(), { timeout: 10_000 }).toBeGreaterThan(0)
    const row = win.getByTestId('plugin-row').filter({ hasText: '正则高亮' })
    await expect(row).toContainText('原生')
    await expect.poll(async () => row.innerText(), { timeout: 10_000 }).toContain('运行中')

    await win.getByTestId('plugin-rules-highlighter-rules').click()
    await expect(win.getByTestId('plugin-rules')).toBeVisible()
    await expect(win.getByTestId('plugin-rules')).not.toBeEmpty()

    // 禁用 → 启用（验证启停与状态刷新）
    await win.getByTestId('plugin-toggle-highlighter-rules').click()
    await expect.poll(async () => row.innerText(), { timeout: 10_000 }).toContain('已禁用')
    await win.getByTestId('plugin-toggle-highlighter-rules').click()
    await expect.poll(async () => row.innerText(), { timeout: 10_000 }).toContain('运行中')

    await expect(win.getByTestId('plugin-install')).toBeVisible()
    await expect(win.getByTestId('plugin-guide')).toContainText('插件开发规则')
  } finally {
    await app.close()
  }
})
