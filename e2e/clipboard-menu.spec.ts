import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('应用菜单：Edit 复制/粘贴为 Ctrl+Shift+C/V，且终端可粘贴与复制', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'clip-')),
    } as Record<string, string>,
  })
  try {
    const win = await app.firstWindow()

    await expect
      .poll(async () => app.evaluate(({ Menu }) => (Menu.getApplicationMenu()?.items ?? []).map((i) => i.label).join('|')), { timeout: 8_000 })
      .toContain('编辑')
    const menu = await app.evaluate(({ Menu }) => {
      const m = Menu.getApplicationMenu()
      if (m === null) return null
      return m.items.map((it) => ({
        label: it.label,
        sub: (it.submenu?.items ?? []).map((s) => ({ label: s.label, acc: (s.accelerator ?? '').toLowerCase() })),
      }))
    })
    expect(menu).not.toBeNull()
    const flat = (menu ?? []).flatMap((i) => i.sub.map((s) => ({ top: i.label, ...s })))
    expect(flat.some((s) => s.label.includes('复制') && /Shift\+C/.test(s.label))).toBe(true)
    expect(flat.some((s) => s.label.includes('粘贴') && /Shift\+V/.test(s.label))).toBe(true)
    expect(flat.some((s) => s.label.includes('查找') && /\+F/.test(s.label))).toBe(true)
    expect(flat.some((s) => s.label.includes('重新加载') && s.acc.includes('shift+r'))).toBe(true)
    expect(flat.some((s) => s.label.includes('开发者工具') && s.acc === 'f12')).toBe(true)

    await win.getByTestId('device-new').click()
    const dlg = win.getByTestId('device-editor')
    await dlg.getByLabel('名称').fill('剪贴板')
    await dlg.getByLabel('协议').selectOption('local')
    await dlg.getByRole('button', { name: '保存并连接' }).click()
    const screen = win.locator('[data-testid="screen"]')
    await expect(screen).toBeVisible({ timeout: 20_000 })
    await win.waitForTimeout(1000)
    await screen.click()

    // 粘贴：系统剪贴板 → Ctrl+Shift+V → 回车执行
    await app.evaluate(({ clipboard }) => clipboard.writeText('echo PASTED_OK'))
    await win.keyboard.press('Control+Shift+V')
    await win.keyboard.press('Enter')
    await expect.poll(async () => screen.innerText(), { timeout: 10_000 }).toContain('PASTED_OK')

    // 复制：全选 + Ctrl+Shift+C → 系统剪贴板
    await app.evaluate(({ clipboard }) => clipboard.writeText(''))
    await win.evaluate(() => {
      ;(window as unknown as { __cotermTerm?: { selectAll: () => void } }).__cotermTerm?.selectAll()
    })
    await win.keyboard.press('Control+Shift+C')
    await expect
      .poll(async () => app.evaluate(({ clipboard }) => clipboard.readText()), { timeout: 5_000 })
      .toContain('PASTED_OK')
  } finally {
    await app.close()
  }
})
