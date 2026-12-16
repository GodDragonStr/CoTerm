import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startFakeZte } from '../packages/test-fixtures/src/fake-zte.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

async function bufferText(win: import('@playwright/test').Page): Promise<string> {
  return win.evaluate(() => {
    const t = (window as unknown as { __cotermTerm?: { buffer: { active: { length: number; getLine: (i: number) => { translateToString: (x?: boolean) => string } | undefined } } } }).__cotermTerm
    if (t === undefined) return ''
    const a = t.buffer.active
    const out: string[] = []
    for (let i = 0; i < a.length; i++) out.push(a.getLine(i)?.translateToString(true) ?? '')
    return out.join('\n')
  })
}

test('连接后缓冲区首行必须是 banner，不能有伪影/错序', async () => {
  const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 10 })
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'art-')) } as Record<string, string>,
  })
  const win = await app.firstWindow()
  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('主机').fill('127.0.0.1')
  await dlg.getByLabel('端口').fill(String(srv.port))
  await dlg.getByLabel('用户名').fill('who')
  await dlg.getByLabel('密码', { exact: true }).fill('pw')
  await dlg.getByRole('button', { name: '保存并连接' }).click()
  await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20000 })

  await expect.poll(async () => bufferText(win), { timeout: 15000 }).toContain('Welcome to ZXR10')
  const text = await bufferText(win)
  const lines = text.split('\n').filter((l) => l.trim() !== '')
  console.log('FIRST_LINES', JSON.stringify(lines.slice(0, 3)))
  // 首行必须是 banner 或 telnet 警告；不能是命令回显/残片
  expect(lines[0]).toMatch(/Telnet is not a secure protocol|Welcome to ZXR10|Username:/)
  // 不能出现"命令回显跑到 banner 之前"
  const cmdIdx = lines.findIndex((l) => l.includes('terminal length 0'))
  const bannerIdx = lines.findIndex((l) => l.includes('Welcome to ZXR10'))
  if (cmdIdx >= 0 && bannerIdx >= 0) expect(cmdIdx).toBeGreaterThan(bannerIdx)
  // 不能有重复写入的痕迹
  expect(text.includes('terminal length 0terminal length 0')).toBe(false)
  await app.close()
  await srv.close()
})
