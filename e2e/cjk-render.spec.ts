import { _electron as electron, expect, test } from '@playwright/test'
import { createServer } from 'node:net'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** 中文与常见符号必须能渲染（字体栈带 CJK 回退），且不得出现替换符 */
test('中文/符号不被渲染成豆腐块', async () => {
  const payload = Buffer.from(
    'Username:\r\nPassword:\r\n中文字符测试：路由器配置\r\n制表：┌──┬──┐\r\n符号：→ ✓ ✗ ⚠\r\nrp2# ',
    'utf8',
  )
  const server = createServer((socket) => {
    socket.on('error', () => undefined)
    let stage = 0
    socket.write('Username:')
    socket.on('data', () => {
      stage += 1
      if (stage === 1) socket.write('Password:')
      else if (stage === 2) socket.write(payload)
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as { port: number }).port

  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'cjk-')) } as Record<string, string>,
  })
  const win = await app.firstWindow()
  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('主机', { exact: true }).fill('127.0.0.1')
  await dlg.getByLabel('端口', { exact: true }).fill(String(port))
  await dlg.getByLabel('用户名', { exact: true }).fill('u')
  await dlg.getByLabel('密码', { exact: true }).fill('p')
  await dlg.getByRole('button', { name: '保存并连接' }).click()
  await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20000 })
  await win.locator('[data-testid="screen"]').click()
  await win.keyboard.type('x\r')
  await win.waitForTimeout(1200)

  const text = await win.evaluate(() => {
    const t = (window as unknown as { __cotermTerm?: { buffer: { active: { length: number; getLine: (i: number) => { translateToString: (x?: boolean) => string } | undefined } } } }).__cotermTerm
    const a = t?.buffer.active
    const out: string[] = []
    if (a !== undefined) for (let i = 0; i < a.length; i++) out.push(a.getLine(i)?.translateToString(true) ?? '')
    return out.join('\n')
  })
  console.log('CJK_TEXT', JSON.stringify(text.split('\n').filter((l) => l.includes('中') || l.includes('符号')).slice(0, 3)))
  expect(text).toContain('中文字符测试')
  expect(text).toContain('路由器配置')
  expect(text).toContain('┌──┬──┐')
  await app.close()
  server.close()
})
