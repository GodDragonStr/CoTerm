import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('海量刷屏稳定性：万行输出后不卡死、行号正确、高亮与输入恢复', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'stress-')),
    } as Record<string, string>,
  })
  try {
    const win = await app.firstWindow()
    await win.getByTestId('device-new').click()
    const dlg = win.getByTestId('device-editor')
    await dlg.getByLabel('名称').fill('压测')
    await dlg.getByLabel('协议').selectOption('local')
    await dlg.getByRole('button', { name: '保存并连接' }).click()
    const screen = win.locator('[data-testid="screen"]')
    await expect(screen).toBeVisible({ timeout: 20_000 })
    await expect.poll(async () => screen.innerText(), { timeout: 15_000 }).toMatch(/[$#%]\s*$/)
    await win.waitForTimeout(500)
    await screen.click()

    // 大量匹配行 + 结束标记（标记只在输出出现，避免匹配到刚输入的命令文本）
    await win.keyboard.type('for i in $(seq 1 12000); do echo "Error STRESS_$i rp1 10.0.0.1"; done; printf \'STRESS_%s_DONE\\n\' OK\r')
    await expect.poll(async () => screen.innerText(), { timeout: 60_000 }).toContain('STRESS_OK_DONE')

    const gutterInfo = (): Promise<{
      lastN: number
      monotonic: boolean
      bufferLength: number
      baseY: number
    }> =>
      win.evaluate(() => {
        const cells = [...document.querySelectorAll('[data-testid="gutter-cell"]')] as HTMLElement[]
        const ns = cells.map((c) => Number(c.dataset['gutterN'] ?? 'NaN')).filter((n) => Number.isFinite(n) && n > 0)
        const term = (window as unknown as { __cotermTerm?: { buffer: { active: { length: number; baseY: number } } } }).__cotermTerm
        return {
          lastN: ns.length > 0 ? ns[ns.length - 1] : 0,
          monotonic: ns.every((n, i) => i === 0 || n >= ns[i - 1]),
          bufferLength: term?.buffer.active.length ?? 0,
          baseY: term?.buffer.active.baseY ?? 0,
        }
      })
    // 行号：最后可见 gutter 行号应接近 12000 级（不能丢失/错乱）
    await expect.poll(async () => (await gutterInfo()).lastN, { timeout: 20_000 }).toBeGreaterThan(11000)
    expect((await gutterInfo()).monotonic).toBe(true)
    // 大行号不能被行号列宽度裁切/遮挡
    const numClip = await win.evaluate(() => {
      const cells = [...document.querySelectorAll('[data-testid="gutter-cell"]')] as HTMLElement[]
      const last = cells[cells.length - 1]
      const span = last?.querySelector('span') as HTMLElement | null
      if (span === null || span === undefined) return { clipped: false }
      return { clipped: span.scrollWidth > span.clientWidth + 1 }
    })
    expect(numClip.clipped).toBe(false)

    // 刷屏后高亮仍存在；输入仍可用（流控恢复）
    await expect
      .poll(async () => win.evaluate(() => document.querySelectorAll('.xterm-decoration').length), { timeout: 10_000 })
      .toBeGreaterThan(0)
    await screen.click()
    await win.keyboard.type('echo AFTER_STRESS\r')
    await expect.poll(async () => screen.innerText(), { timeout: 10_000 }).toContain('AFTER_STRESS')
  } finally {
    await app.close()
  }
})
