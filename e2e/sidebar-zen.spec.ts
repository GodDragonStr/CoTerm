import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('左侧会话栏吸附隐藏/悬停展开 + 纯净窗口模式', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'zen-')),
    } as Record<string, string>,
  })
  try {
    const win = await app.firstWindow()
    await win.getByTestId('device-new').click()
    const dlg = win.getByTestId('device-editor')
    await dlg.getByLabel('名称').fill('布局')
    await dlg.getByLabel('协议').selectOption('local')
    await dlg.getByRole('button', { name: '保存并连接' }).click()
    await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20_000 })

    // 侧栏吸附隐藏
    await expect(win.getByTestId('sidebar')).toBeVisible()
    await win.getByTestId('sidebar-toggle').click()
    await expect(win.getByTestId('sidebar')).toHaveCount(0)
    await expect(win.getByTestId('sidebar-handle')).toBeVisible()
    await expect(win.getByTestId('resizer-sidebar')).toHaveCount(0)

    // 悬停边缘临时展开，点「固定」恢复停靠
    await win.getByTestId('sidebar-wrap').hover()
    await expect(win.getByTestId('sidebar')).toBeVisible()
    await win.getByTestId('sidebar-pin').click()
    await expect(win.getByTestId('sidebar-pin')).toHaveCount(0)
    await expect(win.getByTestId('sidebar')).toBeVisible()
    await expect(win.getByTestId('resizer-sidebar')).toBeVisible()

    // 完全隐藏（无细条），再从标签栏 ☰ 恢复
    await win.getByTestId('sidebar-close').click()
    await expect(win.getByTestId('sidebar-wrap')).toHaveCount(0)
    await expect(win.getByTestId('sidebar-handle')).toHaveCount(0)
    await expect(win.getByTestId('resizer-sidebar')).toHaveCount(0)
    await win.getByTestId('sidebar-toggle').click()
    await expect(win.getByTestId('sidebar')).toBeVisible()

    // 纯净窗口模式
    await win.getByTestId('zen-toggle').click()
    await expect(win.getByTestId('zen-exit')).toBeVisible()
    await expect(win.getByTestId('sidebar-wrap')).toHaveCount(0)
    await expect(win.getByTestId('tab-bar')).toHaveCount(0)
    await expect(win.getByTestId('status-bar')).toHaveCount(0)
    await expect(win.getByTestId('pane-title')).toHaveCount(0)
    await expect(win.locator('[data-testid="screen"]')).toBeVisible()

    // 退出恢复
    await win.getByTestId('zen-exit').click()
    await expect(win.getByTestId('status-bar')).toBeVisible()
    await expect(win.getByTestId('tab-bar')).toBeVisible()
    await expect(win.getByTestId('sidebar')).toBeVisible()
    await expect(win.getByTestId('pane-title')).toHaveCount(1)
  } finally {
    await app.close()
  }
})
