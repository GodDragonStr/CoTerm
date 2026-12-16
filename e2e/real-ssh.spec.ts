import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const HOST = process.env['COTERM_SSH_HOST'] ?? ''
const PORT = Number(process.env['COTERM_SSH_PORT'] ?? '22')
const USER = process.env['COTERM_SSH_USER'] ?? ''
const PASS = process.env['COTERM_SSH_PASS'] ?? ''
test.skip(HOST === '' || USER === '' || PASS === '', '需要 COTERM_SSH_* 环境变量')

test('真机 SSH：勾选信任指纹后可登录', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'rssh-')) } as Record<string, string>,
  })
  const win = await app.firstWindow()
  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('协议').selectOption('ssh')
  await dlg.getByLabel('主机', { exact: true }).fill(HOST)
  await dlg.getByLabel('端口', { exact: true }).fill(String(PORT))
  await dlg.getByLabel('用户名', { exact: true }).fill(USER)
  await dlg.getByLabel('密码', { exact: true }).fill(PASS)
  await dlg.getByTestId('session-trust-hostkey').check()
  await dlg.getByRole('button', { name: '保存并连接' }).click()

  await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 30000 })
  await expect
    .poll(async () =>
      win.evaluate(() => {
        const t = (window as unknown as { __cotermTerm?: { buffer: { active: { length: number; getLine: (i: number) => { translateToString: (x?: boolean) => string } | undefined } } } }).__cotermTerm
        const a = t?.buffer.active
        if (a === undefined) return ''
        let s = ''
        for (let i = 0; i < a.length; i++) s += (a.getLine(i)?.translateToString(true) ?? '') + '\n'
        return s
      }),
    { timeout: 30000 })
    .toContain('CGS Linux')
  await app.close()
})
