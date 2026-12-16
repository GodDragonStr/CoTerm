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
  return { app, win }
}

test('顶栏已移除 + 双击连接 + 预设/诊断', async () => {
  const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 10 })
  const { app, win } = await launch(mkdtempSync(resolve(tmpdir(), 'v2-')))

  // 1) 无重复产品名顶栏
  expect(await win.getByText('终端连接器').count()).toBe(0)

  // 2) 预设：选 ZTE 自动填 telnet + 31018
  await win.getByTestId('device-new').click()
  const ed = win.getByTestId('device-editor')
  await ed.getByTestId('session-preset').selectOption('zte')
  await expect(ed.getByLabel('协议')).toHaveValue('telnet')
  await expect(ed.getByLabel('端口')).toHaveValue('31018')

  // 3) 端口诊断（假设备端口必然开放）
  await ed.getByLabel('主机').fill('127.0.0.1')
  await ed.getByTestId('session-diagnose').click()
  await expect(ed.getByTestId('session-diagnose-result')).toBeVisible({ timeout: 15000 })

  // 4) 保存会话，回到列表后双击连接
  await ed.getByLabel('端口').fill(String(srv.port))
  await ed.getByLabel('用户名').fill('who')
  await ed.getByTestId('session-save').click()
  await expect(win.locator('[data-testid="session-item"]')).toHaveCount(1, { timeout: 10000 })

  // 双击 → 打开对话框（首次无密码），填密码后连接
  await win.locator('[data-testid="session-item"]').first().dblclick()
  await expect(win.getByTestId('device-editor')).toBeVisible()
  await win.getByTestId('device-editor').getByLabel('密码', { exact: true }).fill('pw')
  await win.getByTestId('device-editor').getByRole('button', { name: '保存并连接' }).click()
  await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20000 })

  await app.close()
  await srv.close()
})
