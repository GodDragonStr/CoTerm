import { _electron as electron, expect, test } from '@playwright/test'
import { createServer } from 'node:net'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startFakeZte } from '../packages/test-fixtures/src/fake-zte.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

async function launch() {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'cfg-')) } as Record<string, string>,
  })
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1000, height: 800 })
  return { app, win }
}

async function connectFake(win: import('@playwright/test').Page, port: number): Promise<void> {
  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByPlaceholder('10.0.0.1').fill('127.0.0.1')
  await dlg.getByLabel('端口', { exact: true }).fill(String(port))
  await dlg.getByLabel('用户名', { exact: true }).fill('who')
  await dlg.getByLabel('密码', { exact: true }).fill('pw')
  await dlg.getByRole('button', { name: '保存并连接' }).click()
  await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20000 })
}

test('配置：目录/导入 使用应用内对话框（不再 window.prompt 崩溃），导入非法 JSON 有报错', async () => {
  const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 3 })
  const { app, win } = await launch()
  await connectFake(win, srv.port)

  // 导入：打开应用内对话框
  await win.getByTestId('device-import').click()
  await expect(win.getByTestId('import-dialog')).toBeVisible({ timeout: 5000 })
  // 非法 JSON → 内联报错，对话框不关闭
  await win.getByTestId('prompt-input').fill('{ this is not json')
  await win.getByTestId('prompt-confirm').click()
  await expect(win.getByTestId('prompt-error')).toBeVisible({ timeout: 5000 })
  await expect(win.getByTestId('import-dialog')).toBeVisible()
  // 取消可关闭
  await win.getByTestId('prompt-cancel').click()
  await expect(win.getByTestId('import-dialog')).toHaveCount(0)

  // 目录：打开应用内对话框并取消
  await win.getByTestId('pane-menu-tools').click()
  await win.getByTestId('change-dir').click()
  await expect(win.getByTestId('dir-dialog')).toBeVisible({ timeout: 5000 })
  await win.getByTestId('prompt-cancel').click()
  await expect(win.getByTestId('dir-dialog')).toHaveCount(0)

  await app.close()
  await srv.close()
})

test('配置：预设退格生效、取消记住密码不落盘、协议切换端口正确', async () => {
  const { app, win } = await launch()

  // 新建 → 高级选项里把退格设为 DEL
  await win.getByTestId('device-new').click()
  let dlg = win.getByTestId('device-editor')
  await dlg.getByRole('button', { name: /高级选项/ }).click()
  await dlg.getByTestId('session-backspace').selectOption('del')

  // 取消记住密码 → 保存后不得落盘密码
  await dlg.getByPlaceholder('10.0.0.1').fill('10.9.9.9')
  await dlg.getByLabel('端口', { exact: true }).fill('23')
  await dlg.getByLabel('用户名', { exact: true }).fill('u1')
  await dlg.getByLabel('密码', { exact: true }).fill('secret-pw')
  await dlg.getByTestId('session-remember').uncheck()
  await win.getByTestId('session-save').click()
  await win.waitForTimeout(400)

  const saved = await win.evaluate(async () => {
    const list = (await window.coterm?.listDevices()) ?? []
    const s = list.find((x) => x.host === '10.9.9.9')
    return s === undefined ? null : { backspace: s.options.backspace, remember: s.rememberPassword, hasPassword: s.password !== undefined && s.password !== '' }
  })
  expect(saved).not.toBeNull()
  expect(saved?.backspace).toBe('del')
  expect(saved?.remember).toBe(false)
  expect(saved?.hasPassword).toBe(false) // 取消记住密码 → 不落盘

  // 新建 ssh:2222 → 编辑后切到 telnet，端口不应带 2222
  await win.getByTestId('device-new').click()
  dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('协议', { exact: true }).selectOption('ssh')
  await dlg.getByPlaceholder('10.0.0.1').fill('10.8.8.8')
  await dlg.getByLabel('端口', { exact: true }).fill('2222')
  await dlg.getByLabel('用户名', { exact: true }).fill('u2')
  await win.getByTestId('session-save').click()
  await win.waitForTimeout(300)

  const item = win.getByTestId('session-item').filter({ hasText: '10.8.8.8' }).first()
  await item.getByRole('button', { name: '编辑' }).click()
  dlg = win.getByTestId('device-editor')
  await expect(dlg.getByLabel('端口', { exact: true })).toHaveValue('2222')
  await dlg.getByLabel('协议', { exact: true }).selectOption('telnet')
  await expect(dlg.getByLabel('端口', { exact: true })).not.toHaveValue('2222')
  await win.getByTestId('session-cancel').click()

  await app.close()
})

test('配置：保存并连接可在连接中取消，取消后不连接', async () => {
  const srv = await createServer((socket) => {
    socket.on('error', () => undefined)
    socket.write('Warning: x\r\n\r\nUsername:')
    socket.on('data', (c) => {
      const t = c.toString()
      if (t.includes('who')) socket.write('\r\nPassword:')
      else if (t.includes('pw')) setTimeout(() => socket.write('\r\nrp2#'), 4000) // 慢登录
    })
  }).listen(0, '127.0.0.1')
  await new Promise<void>((r) => srv.once('listening', () => r()))
  const port = (srv.address() as { port: number }).port

  const { app, win } = await launch()
  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByPlaceholder('10.0.0.1').fill('127.0.0.1')
  await dlg.getByLabel('端口', { exact: true }).fill(String(port))
  await dlg.getByLabel('用户名', { exact: true }).fill('who')
  await dlg.getByLabel('密码', { exact: true }).fill('pw')
  await dlg.getByRole('button', { name: '保存并连接' }).click()

  // 对话框即时关闭；终端区出现「连接中… 取消」
  await expect(win.getByTestId('device-editor')).toHaveCount(0, { timeout: 5000 })
  await expect(win.getByTestId('connect-cancel')).toBeVisible({ timeout: 5000 })
  await win.getByTestId('connect-cancel').click()

  // 等慢登录结束：应为"已取消"，不出现终端
  await win.waitForTimeout(5000)
  await expect(win.locator('[data-testid="screen"]')).toHaveCount(0)

  await app.close()
  await new Promise<void>((r) => srv.close(() => r()))
})
