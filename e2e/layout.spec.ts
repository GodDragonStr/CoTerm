import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startFakeZte } from '../packages/test-fixtures/src/fake-zte.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

async function launch(dataDir: string): Promise<{ app: Awaited<ReturnType<typeof electron.launch>>; win: import('@playwright/test').Page }> {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: dataDir } as Record<string, string>,
  })
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 800 })
  return { app, win }
}

test('布局不得塌陷：整页不滚动、终端在视口内、状态栏贴底', async () => {
  const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 40 })
  const { app, win } = await launch(mkdtempSync(resolve(tmpdir(), 'lay-')))

  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('主机', { exact: true }).fill('127.0.0.1')
  await dlg.getByLabel('端口', { exact: true }).fill(String(srv.port))
  await dlg.getByLabel('用户名', { exact: true }).fill('who')
  await dlg.getByLabel('密码', { exact: true }).fill('pw')
  await dlg.getByRole('button', { name: '保存并连接' }).click()
  await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20000 })

  // 制造大量输出 + 多次回车（用户报告的触发路径）
  await win.locator('[data-testid="screen"]').click()
  await win.keyboard.type('show version\r')
  await win.waitForTimeout(1200)
  for (let i = 0; i < 30; i++) await win.keyboard.press('Enter')
  await win.waitForTimeout(800)

  const metrics = await win.evaluate(() => {
    const doc = document.documentElement
    const screen = document.querySelector('[data-testid="screen"]') as HTMLElement | null
    const status = document.querySelector('[data-testid="status-bar"]') as HTMLElement | null
    const sb = screen?.getBoundingClientRect()
    const st = status?.getBoundingClientRect()
    return {
      pageScrollHeight: doc.scrollHeight,
      viewport: window.innerHeight,
      screenTop: sb?.top ?? -1,
      screenBottom: sb?.bottom ?? -1,
      statusTop: st?.top ?? -1,
      statusBottom: st?.bottom ?? -1,
      bodyOverflow: getComputedStyle(document.body).overflow,
    }
  })
  console.log('LAYOUT', JSON.stringify(metrics))

  // 1) 整页不能滚动（溢出必须被限制在终端内部）
  expect(metrics.pageScrollHeight).toBeLessThanOrEqual(metrics.viewport + 1)
  // 2) 终端必须在视口内，且不被挤出
  expect(metrics.screenTop).toBeGreaterThanOrEqual(0)
  expect(metrics.screenBottom).toBeLessThanOrEqual(metrics.viewport + 1)
  // 3) 状态栏贴底，且在终端下方（不能与终端重叠）
  expect(metrics.statusBottom).toBeLessThanOrEqual(metrics.viewport + 1)
  expect(metrics.statusTop).toBeGreaterThanOrEqual(metrics.screenBottom - 1)

  await app.close()
  await srv.close()
})
