import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startFakeZte } from '../packages/test-fixtures/src/fake-zte.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

async function bufferText(win: import('@playwright/test').Page): Promise<string> {
  return win.evaluate(() => {
    const t = (window as unknown as { __cotermTerm?: { buffer: { active: { length: number; getLine: (i: number) => { translateToString: (trim?: boolean) => string } | undefined } } } }).__cotermTerm
    if (t === undefined) return ''
    const active = t.buffer.active
    const out: string[] = []
    for (let i = 0; i < active.length; i++) {
      const line = active.getLine(i)
      if (line !== undefined) out.push(line.translateToString(true))
    }
    return out.filter((l) => l !== '').join('\n')
  })
}

/**
 * 稳定性复现：连接一个"完全稳定"的假设备，静置 12s。
 * 若出现重连横幅 / 疑似断开 / 屏幕被清空，说明是客户端主动断开（问题4）。
 */
test('稳定会话静置 12s 不应断开/清屏', async () => {
  const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 5 })
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'stab-')),
    } as Record<string, string>,
  })
  const win = await app.firstWindow()

  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('主机').fill('127.0.0.1')
  await dlg.getByLabel('端口').fill(String(srv.port))
  await dlg.getByLabel('用户名').fill('who')
  await dlg.getByLabel('密码', { exact: true }).fill('pw')
  await dlg.getByRole('button', { name: '保存并连接' }).click()

  await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20_000 })
  await expect.poll(async () => bufferText(win), { timeout: 20_000 }).toContain('rp2#')

  let sawReconnect = false
  let sawStale = false
  let screenLost = false
  for (let i = 0; i < 12; i++) {
    await win.waitForTimeout(1000)
    if ((await win.getByTestId('reconnect-banner').count()) > 0) sawReconnect = true
    if ((await win.getByTestId('stale-banner').count()) > 0) sawStale = true
    if ((await win.locator('[data-testid="screen"]').count()) === 0) screenLost = true
  }
  const text = await bufferText(win)
  console.log(JSON.stringify({ sawReconnect, sawStale, screenLost, stillPrompt: text.includes('rp2#') }))
  expect({ sawReconnect, sawStale, screenLost }).toEqual({ sawReconnect: false, sawStale: false, screenLost: false })
  expect(text).toContain('rp2#')

  await app.close()
  await srv.close()
})
