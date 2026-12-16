import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('窗口缩放：终端自动重新 fit，页面不产生横向溢出', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'resize-')),
    } as Record<string, string>,
  })
  try {
    const win = await app.firstWindow()
    await win.getByTestId('device-new').click()
    const dlg = win.getByTestId('device-editor')
    await dlg.getByLabel('名称').fill('缩放')
    await dlg.getByLabel('协议').selectOption('local')
    await dlg.getByRole('button', { name: '保存并连接' }).click()
    await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20_000 })
    await win.waitForTimeout(800)

    const cols = (): Promise<number> => win.evaluate(() => (window as unknown as { __cotermTerm?: { cols: number } }).__cotermTerm?.cols ?? 0)
    const wide = await cols()
    expect(wide).toBeGreaterThan(40)

    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0]
      w?.setSize(820, 620)
    })
    await expect.poll(cols, { timeout: 8_000 }).toBeLessThan(wide)

    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0]
      w?.setSize(1320, 860)
    })
    await expect.poll(cols, { timeout: 8_000 }).toBeGreaterThan(40)

    const overflow = await win.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
      bodyOverflow: getComputedStyle(document.body).overflow,
    }))
    expect(overflow.scrollW).toBeLessThanOrEqual(overflow.innerW + 1)
    expect(overflow.bodyOverflow).toBe('hidden')
  } finally {
    await app.close()
  }
})
