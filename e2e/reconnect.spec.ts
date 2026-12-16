import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('断开后保留原屏幕内容，按回车重连并继续编号', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'rc-')),
    } as Record<string, string>,
  })
  try {
    const win = await app.firstWindow()
    await win.getByTestId('device-new').click()
    const dlg = win.getByTestId('device-editor')
    await dlg.getByLabel('名称').fill('重连')
    await dlg.getByLabel('协议').selectOption('local')
    await dlg.getByRole('button', { name: '保存并连接' }).click()
    const screen = win.locator('[data-testid="screen"]')
    await expect(screen).toBeVisible({ timeout: 20_000 })
    await expect.poll(async () => screen.innerText(), { timeout: 15_000 }).toMatch(/[$#%]\s*$/)

    // 刚连接时也应有行号（不应整列消失）
    const gutterInfo = (): Promise<{ lastN: number; numbered: number; monotonic: boolean }> =>
      win.evaluate(() => {
        const cells = [...document.querySelectorAll('[data-testid="gutter-cell"]')] as HTMLElement[]
        const ns = cells.map((c) => Number(c.dataset['gutterN'] ?? 'NaN')).filter((n) => Number.isFinite(n) && n > 0)
        return { lastN: ns.length > 0 ? ns[ns.length - 1] : 0, numbered: ns.length, monotonic: ns.every((n, i) => i === 0 || n >= ns[i - 1]) }
      })
    await expect.poll(async () => (await gutterInfo()).numbered, { timeout: 8_000 }).toBeGreaterThan(0)
    const beforeGutter = await gutterInfo()
    expect(beforeGutter.monotonic).toBe(true)

    await screen.click()
    await win.keyboard.type('echo BEFORE_DISCONNECT\r')
    await expect.poll(async () => screen.innerText(), { timeout: 10_000 }).toContain('BEFORE_DISCONNECT')

    // 结束本地 shell，模拟远端断开
    await win.keyboard.type('exit\r')
    await expect(win.getByTestId('reconnect-banner')).toBeVisible({ timeout: 10_000 })
    // 断开后原屏幕内容仍在（未被清空）
    await expect.poll(async () => screen.innerText(), { timeout: 5_000 }).toContain('BEFORE_DISCONNECT')

    // 按回车触发重连；重连后仍保留原内容并显示分隔符
    await screen.click()
    await win.keyboard.press('Enter')
    await expect(win.getByTestId('reconnect-banner')).toHaveCount(0, { timeout: 15_000 })
    await expect.poll(async () => screen.innerText(), { timeout: 15_000 }).toContain('已重新连接')
    await expect.poll(async () => screen.innerText(), { timeout: 5_000 }).toContain('BEFORE_DISCONNECT')

    // 新会话输出可继续、行号继续递增
    await screen.click()
    await win.keyboard.type('echo AFTER_RECONNECT\r')
    await expect.poll(async () => screen.innerText(), { timeout: 10_000 }).toContain('AFTER_RECONNECT')
    const afterGutter = await gutterInfo()
    expect(afterGutter.lastN).toBeGreaterThan(beforeGutter.lastN)
    expect(afterGutter.monotonic).toBe(true)
  } finally {
    await app.close()
  }
})
