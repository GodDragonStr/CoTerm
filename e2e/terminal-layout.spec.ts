import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startFakeZte } from '../packages/test-fixtures/src/fake-zte.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 终端文字层必须始终渲染在宿主可视区内。
 *
 * 历史 bug：官方 xterm.css 未引入，`.xterm-viewport` 为 static 且高度随历史缓冲区增长，
 * 滚入历史后把 `.xterm-screen` 顶到宿主下方几千像素 → 终端内容整体偏移出视口、
 * 用户看到"回显消失"。此用例只读 DOM 几何（之前所有用例只校验缓冲区的 viewportY/baseY，
 * 逻辑正确但画面已被顶出去，因此漏检）。
 */
test('多次回车滚入历史后，终端文字层仍在宿主可视区内（不得被顶出）', async () => {
  const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 8 })
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'layout-scroll-')) } as Record<string, string>,
  })
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1000, height: 700 })
  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('主机').fill('127.0.0.1')
  await dlg.getByLabel('端口').fill(String(srv.port))
  await dlg.getByLabel('用户名').fill('who')
  await dlg.getByLabel('密码', { exact: true }).fill('pw')
  await dlg.getByRole('button', { name: '保存并连接' }).click()
  await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20000 })
  await win.locator('[data-testid="screen"]').click()

  // 先产出内容，再狂按回车，强制滚入历史缓冲区
  await win.keyboard.type('show version\r')
  await win.waitForTimeout(600)
  for (let i = 0; i < 60; i++) await win.keyboard.press('Enter')
  await win.waitForTimeout(1000)

  const g = await win.evaluate(() => {
    const host = document.querySelector('[data-testid="screen"]') as HTMLElement | null
    const screen = host?.querySelector('.xterm-screen') as HTMLElement | null
    const t = (window as unknown as { __cotermTerm?: any }).__cotermTerm
    const a = t?.buffer.active
    let visibleNonEmpty = 0
    if (a) for (let i = a.viewportY; i < Math.min(a.length, a.viewportY + (t?.rows ?? 0)); i++) {
      if ((a.getLine(i)?.translateToString(true) ?? '').trim() !== '') visibleNonEmpty += 1
    }
    const hr = host?.getBoundingClientRect()
    const sr = screen?.getBoundingClientRect()
    const rowsEl = host?.querySelector('.xterm-rows')
    const rr = rowsEl?.getBoundingClientRect()
    const cell0 = (document.querySelector('[data-testid="gutter-cell"]') as HTMLElement | null)?.getBoundingClientRect()
    return {
      hostTop: Math.round(hr?.top ?? -1), hostBottom: Math.round(hr?.bottom ?? -1), hostClientH: host?.clientHeight ?? -1, hostScrollH: host?.scrollHeight ?? -1,
      screenTop: Math.round(sr?.top ?? -1), screenBottom: Math.round(sr?.bottom ?? -1),
      rowsTop: Math.round(rr?.top ?? -1), gutterCell0Top: Math.round(cell0?.top ?? -1),
      baseY: a?.baseY ?? -1, viewportY: a?.viewportY ?? -1, visibleNonEmpty,
    }
  })
  console.log('LAYOUT_SCROLL', JSON.stringify(g))

  // 已经滚入历史（确实触发了本次 bug 的场景）
  expect(g.baseY).toBeGreaterThan(0)
  // 文字层必须仍在宿主可视区内（修复前 screenTop≈8961 » hostBottom）
  expect(g.screenTop).toBeGreaterThanOrEqual(g.hostTop - 4)
  expect(g.screenTop).toBeLessThan(g.hostTop + 80)
  expect(g.screenBottom).toBeLessThanOrEqual(g.hostBottom + 4)
  // 宿主不应产生纵向溢出（修复前 hostScrollH≈9539 vs clientH≈620）
  expect(g.hostScrollH).toBeLessThan(g.hostClientH + 40)
  // 行号栏首行必须与终端文字首行对齐（避免行号整体偏移）
  expect(Math.abs(g.gutterCell0Top - g.rowsTop)).toBeLessThanOrEqual(2)
  // 视口内确有可见内容
  expect(g.visibleNonEmpty).toBeGreaterThan(5)

  await app.close()
  await srv.close()
})
