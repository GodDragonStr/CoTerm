import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('快捷键设置标签页：查看、修改、立即生效、恢复默认', async () => {
  // 清理共享 Electron localStorage 中的快捷键测试残留，保证默认快捷键
  rmSync(resolve(ROOT, '.cache/xdg-config/Electron/Local Storage'), { recursive: true, force: true })
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'keys-')),
    } as Record<string, string>,
  })
  try {
    const win = await app.firstWindow()
    const newLocal = async (name: string): Promise<void> => {
      await win.getByTestId('device-new').click()
      const dlg = win.getByTestId('device-editor')
      await dlg.getByLabel('名称').fill(name)
      await dlg.getByLabel('协议').selectOption('local')
      await dlg.getByRole('button', { name: '保存并连接' }).click()
      await expect(win.locator('[data-testid="screen"]').last()).toBeVisible({ timeout: 20_000 })
    }
    await newLocal('键A')
    await newLocal('键B')
    await expect(win.getByTestId('tab')).toHaveCount(2)

    await win.getByTestId('settings-toggle').click()
    const view = win.getByTestId('shortcuts-view')
    await expect(view).toBeVisible()
    await expect(win.getByTestId('shortcut-combo-tabPrev')).toHaveText('Alt+[')
    await expect(win.getByTestId('shortcut-combo-find')).toHaveText('Ctrl+F')

    // 修改“下一个标签”为 Ctrl+Shift+L
    await win.getByTestId('shortcut-edit-tabNext').click()
    await win.keyboard.press('Control+Shift+L')
    await expect(win.getByTestId('shortcut-combo-tabNext')).toHaveText('Ctrl+Shift+L')

    // 回到终端标签，用新快捷键切换标签
    await win.getByTestId('tab').nth(0).click()
    await expect(win.getByTestId('tab').nth(0)).toHaveAttribute('data-active', '1')
    await win.keyboard.press('Control+Shift+L')
    await expect(win.getByTestId('tab').nth(1)).toHaveAttribute('data-active', '1')

    // 恢复默认
    await win.getByTestId('settings-toggle').click()
    await win.getByTestId('shortcut-reset').click()
    await expect(win.getByTestId('shortcut-combo-tabNext')).toHaveText('Alt+]')
  } finally {
    await app.close()
  }
})
