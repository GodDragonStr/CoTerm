import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const HOST = process.env['COTERM_REAL_HOST'] ?? ''
const PORT = process.env['COTERM_REAL_PORT'] ?? '23'
const USER = process.env['COTERM_REAL_USER'] ?? ''
const PASS = process.env['COTERM_REAL_PASS'] ?? ''
const live = HOST !== '' && USER !== '' && PASS !== ''

test.skip(!live, '需要 COTERM_REAL_* 环境变量（真机只读验收）')

test('真机 show isis adj：刷屏期间不卡死、行号不错位、打字有回显', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'real-')) } as Record<string, string>,
  })
  try {
    const win = await app.firstWindow()
    await win.getByLabel('主机').fill(HOST)
    await win.getByLabel('端口').fill(PORT)
    await win.getByLabel('用户名').fill(USER)
    await win.getByLabel('密码').fill(PASS)
    await win.getByRole('button', { name: '连接' }).click()
    await expect(win.locator('[data-testid="key-input"]')).toBeVisible({ timeout: 30_000 })
    await win.locator('[data-testid="key-input"]').click()

    await win.keyboard.type('show isis adj\r')
    // 真机这命令约 15s、4000+ 行
    await win.waitForTimeout(12_000)

    // 1) 刷屏期间/之后主线程仍可响应
    const t0 = Date.now()
    await win.evaluate(() => new Promise((r) => setTimeout(() => r('ok'), 10)))
    expect(Date.now() - t0).toBeLessThan(2000)

    // 2) 行号严格递增、且与 gutter 一致（错位的核心判据）
    const rows = await win.locator('[data-testid="screen-row"]').evaluateAll((els) =>
      els.map((e) => ({
        n: e.getAttribute('data-line') ?? '',
        g: e.querySelector('[data-testid="gutter-cell"]')?.getAttribute('data-gutter-n') ?? '',
      })),
    )
    const numbered = rows.map((r) => Number(r.n)).filter((v) => Number.isFinite(v) && v > 0)
    for (let i = 1; i < numbered.length; i++) expect(numbered[i]).toBeGreaterThan(numbered[i - 1] as number)
    expect(rows.filter((r) => r.n !== '' && r.n !== r.g)).toHaveLength(0)

    // 3) 刷屏后打字仍有回显
    await win.locator('[data-testid="key-input"]').click()
    await win.keyboard.type('sho')
    await win.waitForTimeout(1000)
    expect(await win.locator('[data-testid="screen"]').innerText()).toContain('sho')
  } finally {
    await app.close()
  }
})
