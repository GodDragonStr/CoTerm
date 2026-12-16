import { _electron as electron, expect, test } from '@playwright/test'
import { createServer } from 'node:net'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 设备接受连接后立即 RST（ECONNRESET）——用户遇到的崩溃场景。
 * 期望：连接失败但给出可读错误（"连接被设备重置…"），且主进程不崩溃、界面仍可用。
 * 修复前：未常驻的 socket 'error' 会变成主进程未捕获异常 → Electron 弹 "Uncaught Exception"。
 */
test('连接被设备重置(ECONNRESET)：显示可读错误且应用不崩溃', async () => {
  const server = createServer((sock) => {
    sock.on('error', () => undefined)
    sock.write('Username:')
    // 100ms 后强制 RST：模拟"接受连接后立即重置"
    setTimeout(() => sock.resetAndDestroy(), 100)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as { port: number }).port

  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'reset-')) } as Record<string, string>,
  })
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1000, height: 700 })
  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('协议').selectOption('telnet').catch(() => undefined)
  await dlg.getByLabel('主机').fill('127.0.0.1')
  await dlg.getByLabel('端口').fill(String(port))
  await dlg.getByLabel('用户名').fill('who')
  await dlg.getByLabel('密码', { exact: true }).fill('pw')
  await dlg.getByRole('button', { name: '保存并连接' }).click()

  // 连接应失败：不出现终端屏幕
  await expect(win.locator('[data-testid="screen"]')).toHaveCount(0, { timeout: 20000 })
  // 必须给出可读结论（被设备重置），而不是裸 errno 或崩溃
  await expect(win.getByText(/连接被设备重置|ECONNRESET|重置/)).toBeVisible({ timeout: 20000 })

  // 主进程/界面仍存活可用（崩溃则这里会超时）
  expect(await win.evaluate(() => 2 + 2)).toBe(4)
  // 还能再次打开新建会话对话框（应用可交互）
  await win.getByTestId('device-new').click()
  await expect(win.getByTestId('device-editor')).toBeVisible({ timeout: 5000 })

  await app.close()
  server.close()
})
