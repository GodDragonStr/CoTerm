import { _electron as electron, expect, test } from '@playwright/test'
import { createServer } from 'node:net'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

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
 * GBK 端到端（M-BASE-1），按真实设备时序：
 * 登录完成 → 连接就绪 → 输入命令 → 设备回 GBK「中文」→ 终端正确显示、无替换符。
 */
test('GBK：设备回 GBK 中文，终端按所选字符集正确显示', async () => {
  const gbk = Buffer.from([0xd6, 0xd0, 0xce, 0xc4]) // 中文（GBK）
  const server = createServer((socket) => {
    socket.setNoDelay(true)
    socket.on('error', () => undefined)
    let stage: 'user' | 'pass' | 'shell' = 'user'
    let buf = ''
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
      buf += text
      let idx = buf.search(/[\r\n]/)
      while (idx >= 0) {
        const line = buf.slice(0, idx).replace(/\r/g, '').trim()
        buf = buf.slice(idx + 1)
        if (line.includes('show cn')) {
          // 设备回：中文 + 提示符
          socket.write(Buffer.concat([Buffer.from('\r\n'), gbk, Buffer.from('\r\nrp2# ')]))
        } else {
          socket.write('\r\nrp2# ')
        }
        idx = buf.search(/[\r\n]/)
      }
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const port = (server.address() as { port: number }).port

  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'gbk-')),
    } as Record<string, string>,
  })
  const win = await app.firstWindow()

  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('主机').fill('127.0.0.1')
  await dlg.getByLabel('端口').fill(String(port))
  await dlg.getByLabel('用户名').fill('who')
  await dlg.getByLabel('密码', { exact: true }).fill('pw')
  await dlg.getByRole('button', { name: /高级选项/ }).click()
  await dlg.getByTestId('session-charset').selectOption('gbk')
  await dlg.getByRole('button', { name: '保存并连接' }).click()

  await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20_000 })
  await expect.poll(async () => bufferText(win), { timeout: 20_000 }).toContain('rp2#')

  // 连接就绪后，输入命令触发设备回 GBK 中文
  await win.locator('[data-testid="screen"]').click()
  await win.keyboard.type('show cn')
  await win.keyboard.press('Enter')

  await expect.poll(async () => bufferText(win), { timeout: 20_000 }).toContain('中文')
  expect(await bufferText(win)).not.toContain('\uFFFD')

  await app.close()
  await server.close()
})
