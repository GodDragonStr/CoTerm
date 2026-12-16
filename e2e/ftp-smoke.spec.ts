import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('FTP 协议：表单选项存在，连接失败给出友好提示', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'ftp-')),
    } as Record<string, string>,
  })
  const win = await app.firstWindow()

  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('名称').fill('FTP 冒烟')
  await dlg.getByLabel('协议').selectOption('ftp')
  await expect(dlg.getByTestId('session-ftps')).toBeVisible()

  await dlg.getByLabel('主机', { exact: true }).fill('127.0.0.1')
  await dlg.getByLabel('端口').fill('1')
  await dlg.getByLabel('用户名').fill('anonymous')
  await dlg.getByRole('button', { name: '保存并连接' }).click()

  // 没有 FTP 服务 → 连接失败应给出友好提示，而不是崩溃
  await expect(win.getByText(/FTP 连接失败/)).toBeVisible({ timeout: 20_000 })
  await app.close()
})
