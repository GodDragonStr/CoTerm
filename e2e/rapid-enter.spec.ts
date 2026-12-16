import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startFakeZte } from '../packages/test-fixtures/src/fake-zte.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('快速多次回车：屏幕与行号栏必须一致，内容不得错位', async () => {
  const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 5 })
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'rapid-')) } as Record<string, string>,
  })
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1000, height: 700 })
  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('主机', { exact: true }).fill('127.0.0.1')
  await dlg.getByLabel('端口', { exact: true }).fill(String(srv.port))
  await dlg.getByLabel('用户名', { exact: true }).fill('who')
  await dlg.getByLabel('密码', { exact: true }).fill('pw')
  await dlg.getByRole('button', { name: '保存并连接' }).click()
  await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20000 })
  await win.locator('[data-testid="screen"]').click()

  // 快速敲 40 次回车（用户报告的触发路径）
  for (let i = 0; i < 40; i++) await win.keyboard.press('Enter')
  await win.waitForTimeout(1200)

  const result = await win.evaluate(() => {
    const t = (window as unknown as { __cotermTerm?: { buffer: { active: { length: number; baseY: number; viewportY: number; getLine: (i: number) => { translateToString: (x?: boolean) => string } | undefined } }; rows: number; cols: number } }).__cotermTerm
    const a = t?.buffer.active
    const lines: string[] = []
    if (a !== undefined) {
      for (let i = 0; i < a.length; i++) lines.push(a.getLine(i)?.translateToString(true) ?? '')
    }
    const nonEmpty = lines.filter((l) => l.trim() !== '').length
    const gutter = [...document.querySelectorAll('[data-testid="gutter-cell"]')]
      .map((e) => e.getAttribute('data-gutter-n') ?? '')
      .filter((v) => v !== '').length
    return { termLines: a?.length ?? -1, nonEmpty, gutter, cols: t?.cols ?? -1, rows: t?.rows ?? -1, pageScroll: document.documentElement.scrollHeight, viewport: window.innerHeight }
  })
  console.log('RAPID', JSON.stringify(result))

  // 屏幕上必须真的有内容（不能只剩光标）
  expect(result.nonEmpty).toBeGreaterThan(10)
  // 行号栏不能比终端实际内容还多（不能凭空多出行号）
  expect(result.gutter).toBeLessThanOrEqual(result.termLines)
  // 整页不滚动
  expect(result.pageScroll).toBeLessThanOrEqual(result.viewport + 1)
  await app.close()
  await srv.close()
})
