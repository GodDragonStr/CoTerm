import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startFakeZte } from '../packages/test-fixtures/src/fake-zte.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function launch(dataDir: string): Promise<{ app: Awaited<ReturnType<typeof electron.launch>>; win: import('@playwright/test').Page }> {
  return electron
    .launch({
      args: ['out/app/main.cjs', '--no-sandbox'],
      env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: dataDir } as Record<string, string>,
    })
    .then(async (app) => ({ app, win: await app.firstWindow() }))
}

test('会话记忆：保存名称/分组/密码 → 重启后双击直连', async () => {
  const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 10 })
  const dataDir = mkdtempSync(resolve(tmpdir(), 'sessv2-'))

  // 第一次启动：创建并保存会话（含密码）
  {
    const { app, win } = await launch(dataDir)
    await win.getByTestId('device-new').click()
    const dlg = win.getByTestId('device-editor')
    await dlg.getByLabel('名称').fill('rp3')
    await dlg.getByLabel('分组').fill('Harry')
    await dlg.getByLabel('主机').fill('127.0.0.1')
    await dlg.getByLabel('端口').fill(String(srv.port))
    await dlg.getByLabel('用户名').fill('who')
    await dlg.getByLabel('密码', { exact: true }).fill('pw')
    await dlg.getByTestId('session-remember').check()
    await dlg.getByTestId('session-save').click()
    await expect(win.locator('[data-testid="session-item"]')).toHaveCount(1, { timeout: 10000 })
    await expect(win.locator('[data-testid="session-item"]')).toContainText('rp3')
    await app.close()
  }

  // 第二次启动：列表仍在，双击直接连上（不再要求密码）
  {
    const { app, win } = await launch(dataDir)
    await expect(win.locator('[data-testid="session-item"]')).toHaveCount(1, { timeout: 10000 })
    await win.locator('[data-testid="session-item"]').first().dblclick()
    await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20000 })
    // 没有弹出要求输入密码的对话框
    expect(await win.getByTestId('device-editor').count()).toBe(0)
    await expect
      .poll(async () =>
        win.evaluate(() => {
          const t = (window as unknown as { __cotermTerm?: { buffer: { active: { length: number; getLine: (i: number) => { translateToString: (x?: boolean) => string } | undefined } } } }).__cotermTerm
          if (t === undefined) return ''
          const a = t.buffer.active
          let s = ''
          for (let i = 0; i < a.length; i++) s += (a.getLine(i)?.translateToString(true) ?? '') + '\n'
          return s
        }),
      { timeout: 15000 })
      .toContain('Welcome to ZXR10')
    await app.close()
  }

  await srv.close()
})

test('改端口后仍只有一条会话（id 稳定）', async () => {
  const { app, win } = await launch(mkdtempSync(resolve(tmpdir(), 'sessv2b-')))
  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('主机').fill('10.0.0.9')
  await dlg.getByLabel('端口').fill('31018')
  await dlg.getByLabel('用户名').fill('who')
  await dlg.getByTestId('session-save').click()
  await expect(win.locator('[data-testid="session-item"]')).toHaveCount(1, { timeout: 10000 })

  await win.locator('[data-testid="session-item"]').getByRole('button', { name: '编辑' }).click()
  await win.getByTestId('device-editor').getByLabel('端口').fill('23')
  await win.getByTestId('device-editor').getByTestId('session-save').click()
  await expect(win.locator('[data-testid="session-item"]')).toHaveCount(1, { timeout: 10000 })
  await expect(win.locator('[data-testid="session-item"]')).toContainText('23')
  await app.close()
})
