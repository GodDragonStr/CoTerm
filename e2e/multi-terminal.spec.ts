import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startFakeZte } from '../packages/test-fixtures/src/fake-zte.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

async function connect(win: import('@playwright/test').Page, port: number): Promise<void> {
  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('主机').fill('127.0.0.1')
  await dlg.getByLabel('端口').fill(String(port))
  await dlg.getByLabel('用户名').fill('who')
  await dlg.getByLabel('密码', { exact: true }).fill('pw')
  await dlg.getByRole('button', { name: '保存并连接' }).click()
}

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

test('同一会话可多开为多标签，切换标签内容保留', async () => {
  const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 5 })
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'multi-')),
    } as Record<string, string>,
  })
  const win = await app.firstWindow()

  // 第一次连接 → 一个标签
  await connect(win, srv.port)
  await expect(win.getByTestId('tab')).toHaveCount(1, { timeout: 20_000 })
  await expect.poll(async () => bufferText(win), { timeout: 20_000 }).toContain('rp2#')

  // 同一会话再开一个连接：双击左侧已保存会话 → 新标签（多开）
  await expect(win.getByTestId('session-item').first()).toBeVisible({ timeout: 10_000 })
  await win.getByTestId('session-item').first().dblclick()
  await expect(win.getByTestId('tab')).toHaveCount(2, { timeout: 20_000 })

  // 切回第一个标签：内容不应丢失（历史缓冲可重放）
  await win.getByTestId('tab').nth(0).click()
  await expect(win.locator('[data-testid="screen"]')).toHaveCount(1, { timeout: 10_000 })
  await expect.poll(async () => bufferText(win), { timeout: 10_000 }).toContain('rp2#')

  await app.close()
  await srv.close()
})
