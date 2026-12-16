import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('窗口查找：Ctrl+F 在大输出中定位并选中匹配', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'find-')),
    } as Record<string, string>,
  })
  try {
    const win = await app.firstWindow()
    await win.getByTestId('device-new').click()
    const dlg = win.getByTestId('device-editor')
    await dlg.getByLabel('名称').fill('查找')
    await dlg.getByLabel('协议').selectOption('local')
    await dlg.getByRole('button', { name: '保存并连接' }).click()
    const screen = win.locator('[data-testid="screen"]')
    await expect(screen).toBeVisible({ timeout: 20_000 })
    await expect.poll(async () => screen.innerText(), { timeout: 15_000 }).toMatch(/[$#%]\s*$/)
    await win.waitForTimeout(500)
    await screen.click()
    await win.keyboard.type('for i in $(seq 1 300); do echo "LINE_$i FINDME_777"; done\r')
    await expect.poll(async () => screen.innerText(), { timeout: 15_000 }).toContain('LINE_300 FINDME_777')

    await win.keyboard.press('Control+F')
    const bar = win.getByTestId('find-bar')
    await expect(bar).toBeVisible({ timeout: 5_000 })
    const input = win.getByTestId('find-input')
    await input.fill('LINE_300 FINDME')
    await expect(win.getByTestId('find-count')).toContainText('1/1')
    const sel = await win.evaluate(() => (window as unknown as { __cotermTerm?: { getSelection: () => string } }).__cotermTerm?.getSelection() ?? '')
    expect(sel).toContain('LINE_300 FINDME')
    // 当前匹配预览 / 全部匹配着色 / 滚动条分布预览 / 图例
    await expect(win.getByTestId('find-preview')).toContainText('LINE_300 FINDME')
    await expect(win.getByTestId('find-legend')).toContainText('当前匹配')
    await expect(win.getByTestId('find-legend')).toContainText('其它匹配')
    await expect(win.getByTestId('find-ruler')).toBeVisible()
    await expect(win.getByTestId('find-ruler-current')).toBeAttached()
    await expect.poll(async () => win.evaluate(() => document.querySelectorAll('.xterm-decoration').length), { timeout: 5_000 }).toBeGreaterThan(0)

    await input.fill('LINE_')
    await expect(win.getByTestId('find-count')).toContainText('/')
    const sel2 = await win.evaluate(() => (window as unknown as { __cotermTerm?: { getSelection: () => string } }).__cotermTerm?.getSelection() ?? '')
    expect(sel2.startsWith('LINE_')).toBe(true)

    await win.keyboard.press('Escape')
    await expect(bar).toHaveCount(0)
  } finally {
    await app.close()
  }
})
