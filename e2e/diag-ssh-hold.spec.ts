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

async function bufferText(win: import('@playwright/test').Page): Promise<string> {
  return win.evaluate(() => {
    const t = (window as unknown as { __cotermTerm?: { buffer: { active: { length: number; getLine: (i: number) => { translateToString: (trim?: boolean) => string } | undefined } } } }).__cotermTerm
    if (t === undefined) return ''
    const a = t.buffer.active
    const out: string[] = []
    for (let i = 0; i < a.length; i++) {
      const l = a.getLine(i)
      if (l !== undefined) out.push(l.translateToString(true))
    }
    return out.filter((x) => x !== '').join('\n')
  })
}

test('SSH 真机静置 25s：记录何时出现重连/疑似断开/清屏', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'sshhold-')),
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
  await expect.poll(async () => bufferText(win), { timeout: 40_000 }).toContain('root@')

  const t0 = Date.now()
  let firstReconnect: number | undefined
  let firstStale: number | undefined
  let firstScreenLost: number | undefined
  for (let i = 0; i < 25; i++) {
    await win.waitForTimeout(1000)
    const el = Date.now() - t0
    if (firstReconnect === undefined && (await win.getByTestId('reconnect-banner').count()) > 0) firstReconnect = el
    if (firstStale === undefined && (await win.getByTestId('stale-banner').count()) > 0) firstStale = el
    if (firstScreenLost === undefined && (await win.locator('[data-testid="screen"]').count()) === 0) firstScreenLost = el
  }
  console.log(JSON.stringify({ firstReconnect, firstStale, firstScreenLost, stillPrompt: (await bufferText(win)).includes('root@') }))
  await app.close()
})
