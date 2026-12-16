import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const host = process.env['COTERM_SSH_HOST']
const port = process.env['COTERM_SSH_PORT'] ?? '22'
const user = process.env['COTERM_SSH_USER'] ?? ''
const pass = process.env['COTERM_SSH_PASS'] ?? ''
test.skip(host === undefined || user === '' || pass === '', '需要 COTERM_SSH_*')

test('轨迹捕捉：真实会话的命令与文件交互进入轨迹', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'traj-')),
    } as Record<string, string>,
  })
  const win = await app.firstWindow()

  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('协议').selectOption('ssh')
  await dlg.getByLabel('主机', { exact: true }).fill(host as string)
  await dlg.getByLabel('端口').fill(port)
  await dlg.getByLabel('用户名').fill(user)
  await dlg.getByLabel('密码', { exact: true }).fill(pass)
  await dlg.getByTestId('session-trust-hostkey').check()
  await dlg.getByRole('button', { name: '保存并连接' }).click()
  await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20_000 })

  // 执行一条命令（产生 command 轨迹）
  await win.locator('[data-testid="screen"]').click()
  await win.keyboard.type('whoami\r')
  await win.waitForTimeout(500)
  // 打开远端文件面板（产生 file.list 轨迹）
  await win.getByTestId('pane-menu-tools').click()
  await win.getByTestId('pane-files').click()
  await expect.poll(async () => win.getByTestId('file-row').count(), { timeout: 15_000 }).toBeGreaterThan(0)

  const kinds = await win.evaluate(async () => {
    const api = (window as unknown as { coterm: { queryTrajectory: (q: unknown) => Promise<Array<{ kind: string }>> } }).coterm
    const list = await api.queryTrajectory({})
    return list.map((e) => e.kind)
  })
  expect(kinds).toContain('session.start')
  expect(kinds).toContain('command')
  expect(kinds).toContain('file')

  // 轨迹面板 UI：打开并确认时间线有记录
  await win.getByTestId('trajectory-toggle').click()
  await expect(win.getByTestId('trajectory-panel')).toBeVisible({ timeout: 10_000 })
  await expect.poll(async () => win.getByTestId('trajectory-row').count(), { timeout: 15_000 }).toBeGreaterThan(0)

  await app.close()
})
