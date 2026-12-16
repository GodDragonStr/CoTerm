import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startFakeZte } from '../packages/test-fixtures/src/fake-zte.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('长会话可滚动查看，且能一键回到底部', async () => {
  const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 60 })
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'scroll-')) } as Record<string, string>,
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
  await win.keyboard.type('show version\r')
  // 不自动翻页：模拟用户手动按空格翻页（每页 24 行）
  for (let i = 0; i < 5; i++) {
    await win.waitForTimeout(150)
    await win.keyboard.press('Space')
  }
  await expect
    .poll(async () => win.evaluate(() => ((window as unknown as { __cotermTerm?: { buffer: { active: { length: number } } } }).__cotermTerm?.buffer.active.length) ?? 0), { timeout: 20000 })
    .toBeGreaterThan(60)

  const viewportY = () => win.evaluate(() => ((window as unknown as { __cotermTerm?: { buffer: { active: { viewportY: number } } } }).__cotermTerm?.buffer.active.viewportY) ?? -1)
  const before = await viewportY()

  // 滚轮上翻（鼠标悬停在终端上）
  const box = await win.locator('[data-testid="screen"]').boundingBox()
  await win.mouse.move(box!.x + 200, box!.y + 200)
  await win.mouse.wheel(0, -600)
  await win.waitForTimeout(300)
  const afterUp = await viewportY()
  expect(afterUp).toBeLessThan(before)

  // Shift+PageDown 下翻
  await win.keyboard.down('Shift')
  await win.keyboard.press('PageDown')
  await win.keyboard.up('Shift')
  await win.waitForTimeout(200)

  // 一键回到底部
  await win.getByTestId('pane-menu-view').click()
  await win.getByTestId('scroll-bottom').click()
  await win.waitForTimeout(300)
  const afterBottom = await viewportY()
  const maxY = await win.evaluate(() => {
    const t = (window as unknown as { __cotermTerm?: { buffer: { active: { baseY: number } } } }).__cotermTerm
    return t?.buffer.active.baseY ?? -1
  })
  expect(afterBottom).toBe(maxY)

  await app.close()
  await srv.close()
})

test('可拖动滚动条：拖动拇指能定位历史，且状态栏显示构建时间', async () => {
  const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 80 })
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'sb-')) } as Record<string, string>,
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
  await win.keyboard.type('show version\r')
  // 不自动翻页：模拟用户手动按空格翻页（每页 24 行）
  for (let i = 0; i < 5; i++) {
    await win.waitForTimeout(150)
    await win.keyboard.press('Space')
  }
  await expect.poll(async () => win.evaluate(() => ((window as unknown as { __cotermTerm?: { buffer: { active: { baseY: number } } } }).__cotermTerm?.buffer.active.baseY) ?? 0), { timeout: 20000 }).toBeGreaterThan(20)

  // 滚动条拇指出现
  const thumb = win.getByTestId('scrollbar-thumb')
  await expect(thumb).toBeVisible()

  // 拖动到顶部
  const box = (await thumb.boundingBox())!
  await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await win.mouse.down()
  await win.mouse.move(box.x + box.width / 2, box.y - 400, { steps: 8 })
  await win.mouse.up()
  await win.waitForTimeout(300)
  const viewportY = await win.evaluate(() => ((window as unknown as { __cotermTerm?: { buffer: { active: { viewportY: number } } } }).__cotermTerm?.buffer.active.viewportY) ?? -1)
  expect(viewportY).toBeLessThan(5)

  // 状态栏构建时间
  await expect(win.getByTestId('build-info')).toContainText('构建')

  await app.close()
  await srv.close()
})
