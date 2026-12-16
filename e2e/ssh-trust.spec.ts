import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('SSH 会话必须能勾选「信任主机指纹」，否则一律连不上', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'ssh-')) } as Record<string, string>,
  })
  const win = await app.firstWindow()
  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')

  // telnet 时不显示 SSH 专属选项
  await expect(dlg.getByTestId('session-trust-hostkey')).toHaveCount(0)
  await dlg.getByLabel('协议').selectOption('ssh')
  await expect(dlg.getByTestId('session-trust-hostkey')).toBeVisible()

  // 勾选后保存，落库的 options.trustHostKey 必须为 true
  await dlg.getByLabel('主机', { exact: true }).fill('10.0.0.1')
  await dlg.getByLabel('端口').fill('22')
  await dlg.getByLabel('用户名').fill('root')
  await dlg.getByLabel('密码', { exact: true }).fill('x')
  await dlg.getByTestId('session-trust-hostkey').check()
  await dlg.getByTestId('session-save').click()
  await expect(win.locator('[data-testid="session-item"]')).toHaveCount(1, { timeout: 10000 })
  const stored = await win.evaluate(async () => {
    const api = (window as unknown as { coterm: { listDevices: () => Promise<Array<{ options: { trustHostKey: boolean } }>> } }).coterm
    return (await api.listDevices())[0]?.options.trustHostKey
  })
  expect(stored).toBe(true)
  await app.close()
})
