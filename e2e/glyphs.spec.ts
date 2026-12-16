import { _electron as electron, expect, test } from '@playwright/test'
import { createServer } from 'node:net'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 屏幕 = 设备原始字节流（VT 解释结果）。
 * 渲染层不得做任何文本级改写：缺字形字符（Nerd Font 图标、emoji）原样交给 xterm，
 * 由字体栈兜底；真正缺字形时按标准终端行为显示占位，绝不改写码位。
 * 这里验证「字节原样透传、中文/框线/emoji 不丢、不产生解码替换符」。
 */
test('缺字形字符原样透传：中文/框线/emoji 不丢，且不产生替换符', async () => {
  // U+E0B0（Nerd Font 图标，本机无字体）+ emoji + 中文 + 框线
  const payload = Buffer.from('用户名\r\n\uE0B0 图标行\r\nemoji: 😀\r\n框线: ┌──┐\r\nrp2# ', 'utf8')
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
    env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'glyph-')) } as Record<string, string>,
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
  console.log('GLYPH_TEXT', JSON.stringify(text.split('\n').filter((l) => l.includes('图标') || l.includes('emoji') || l.includes('框线'))))

  // 字节原样透传：图标码位不应被改写掉
  expect(text).toContain('\uE0B0')
  expect(text).toContain('图标行')
  expect(text).toContain('emoji: 😀')
  // 不应出现替换符（真正的解码失败信号）
  expect(text.includes('\uFFFD')).toBe(false)
  // 框线必须保留
  expect(text).toContain('┌──┐')
  await app.close()
  server.close()
})
