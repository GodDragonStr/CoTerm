import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startFakeZte } from '../packages/test-fixtures/src/fake-zte.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('诊断面板能导出原始字节（含可读视图与 HEX）', async () => {
  const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 5 })
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'diagp-')) } as Record<string, string>,
  })
  const win = await app.firstWindow()
  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('主机', { exact: true }).fill('127.0.0.1')
  await dlg.getByLabel('端口', { exact: true }).fill(String(srv.port))
  await dlg.getByLabel('用户名', { exact: true }).fill('who')
  await dlg.getByLabel('密码', { exact: true }).fill('pw')
  await dlg.getByRole('button', { name: '保存并连接' }).click()
  await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20000 })
  await win.locator('[data-testid="screen"]').click()
  await win.keyboard.type('show clock\r')
  await win.waitForTimeout(600)

  await win.getByTestId('pane-menu-tools').click()
  await win.getByTestId('pane-diagnose').click()
  const panel = win.getByTestId('diag-panel')
  await expect(panel).toBeVisible()
  // HEX 里应出现 16:34 的字节（"16:34" = 31 36 3a 33 34）
  await expect(panel).toContainText('31 36 3a 33 34', { timeout: 10000 })
  await panel.getByRole('button', { name: '关闭' }).click()
  await expect(panel).toHaveCount(0)
  await app.close()
  await srv.close()
})
