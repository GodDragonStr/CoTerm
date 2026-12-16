import { _electron as electron, expect, test } from '@playwright/test'
import { createServer } from 'node:net'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 回显完整性回归（真机场景）：
 * TCP 会把一个多字节字符切到两个 chunk；紧接着的 chunk 里若含本机缺字形的字符
 * （Nerd Font 图标 U+E0B0），渲染层若把「解码后的字符串」而非原始字节交给 xterm，
 * 会造成 xterm 内部的字节解码状态与已缓存的部分字节错位 → 中文变成替换符/残片。
 *
 * 这是"回显不正常"的根因之一：屏幕内容必须由原始字节流决定。
 */
test('多字节字符跨 TCP 分包 + 缺字形字符：不得产生替换符或残片', async () => {
  const cjk = Buffer.from('中', 'utf8') // E4 B8 AD
  const icon = Buffer.from('\uE0B0', 'utf8') // EE 83 B0（本机无字形）
  const server = createServer((socket) => {
    socket.setNoDelay(true)
    socket.on('error', () => undefined)
    let stage: 'user' | 'pass' | 'shell' = 'user'
    let shellBuf = ''
    socket.write('Username:')
    socket.on('data', (chunk) => {
      const text = chunk.toString('utf8')
      if (stage === 'user') {
        stage = 'pass'
        socket.write('Password:')
        return
      }
      if (stage === 'pass') {
        stage = 'shell'
        socket.write('\r\nrp2# ')
        return
      }
      // shell：按行累积（xterm 逐键发送，必须等整行到齐再判定）
      shellBuf += text
      if (!/[\r\n]/.test(shellBuf)) return
      const line = shellBuf.replace(/[\r\n]/g, '').trim()
      shellBuf = ''
      // 收到 "go"：把「中」切成两段 TCP 发送，第二段带缺字形图标
      if (line === 'go') {
        socket.write(cjk.subarray(0, 2))
        setTimeout(() => {
          socket.write(Buffer.concat([cjk.subarray(2), icon, Buffer.from('\r\nDONE\r\nrp2# ', 'utf8')]))
        }, 150)
        return
      }
      // 其它命令（能力探测的 terminal length 0 等）一律回提示符
      socket.write('\r\nrp2# ')
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as { port: number }).port

  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'echo-int-')) } as Record<string, string>,
  })
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1000, height: 700 })
  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('主机').fill('127.0.0.1')
  await dlg.getByLabel('端口').fill(String(port))
  await dlg.getByLabel('用户名').fill('u')
  await dlg.getByLabel('密码', { exact: true }).fill('p')
  await dlg.getByRole('button', { name: '保存并连接' }).click()
  await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20000 })
  await win.locator('[data-testid="screen"]').click()

  await win.keyboard.type('go\r')
  await win.waitForTimeout(1200)

  const text = await win.evaluate(() => {
    const t = (window as unknown as { __cotermTerm?: { buffer: { active: { length: number; getLine: (i: number) => { translateToString: (x?: boolean) => string } | undefined } } } }).__cotermTerm
    const a = t?.buffer.active
    const out: string[] = []
    if (a !== undefined) for (let i = 0; i < a.length; i++) out.push(a.getLine(i)?.translateToString(true) ?? '')
    return out.join('\n')
  })
  console.log('ECHO_INTEGRITY', JSON.stringify(text.split('\n').filter((l) => l.includes('中') || l.includes('DONE') || l.includes('\uFFFD'))))

  // 1) 中文必须完整，不得因分包变成替换符
  expect(text).toContain('中')
  expect(text.includes('\uFFFD')).toBe(false)
  // 2) 后续输出也必须完整
  expect(text).toContain('DONE')

  await app.close()
  server.close()
})
