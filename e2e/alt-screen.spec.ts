import { _electron as electron, expect, test } from '@playwright/test'
import { createServer } from 'node:net'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 全屏程序（screen/vim/less 的备用屏）回归：
 * - 进入备用屏：不显示行号（流式行号与可视行不再对应）；
 * - 退出备用屏：原正常屏内容恢复；只有"有内容的行"才有行号，底部空行不得带行号。
 */
test('备用屏：进入隐藏行号、退出恢复原内容且空行不编号', async () => {
  const server = createServer((socket) => {
    socket.setNoDelay(true)
    socket.on('error', () => undefined)
    let stage: 'user' | 'pass' | 'shell' = 'user'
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
        socket.write('\r\nPRE-LINE-1\r\nPRE-LINE-2\r\nPRE-LINE-3\r\nrp2# ')
        setTimeout(() => {
          socket.write('\x1b[?1049h') // 进入备用屏
          socket.write('\x1b[2J\x1b[H')
          socket.write('SCREEN-TOP-A\r\nSCREEN-TOP-B\r\n')
          for (let i = 0; i < 12; i++) socket.write('\r\n')
          socket.write('SCREEN-BOTTOM')
          setTimeout(() => {
            socket.write('\x1b[?1049l') // 退出备用屏
            socket.write('\r\nAFTER-EXIT\r\nrp2# ')
          }, 1500)
        }, 300)
        return
      }
      if (/[\r\n]/.test(text)) socket.write('\r\nrp2# ')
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
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'alt-')),
    } as Record<string, string>,
  })
  const win = await app.firstWindow()

  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('主机').fill('127.0.0.1')
  await dlg.getByLabel('端口').fill(String(port))
  await dlg.getByLabel('用户名').fill('who')
  await dlg.getByLabel('密码', { exact: true }).fill('pw')
  await dlg.getByRole('button', { name: '保存并连接' }).click()
  await win.locator('[data-testid="screen"]').click()

  const read = async (): Promise<{ type: string; lines: string[]; numbers: number[] }> => {
    const info = await win.evaluate(() => {
      const t = (window as unknown as { __cotermTerm?: { buffer: { active: { type: string; length: number; getLine: (i: number) => { translateToString: (x?: boolean) => string } | undefined } } } }).__cotermTerm
      const a = t?.buffer.active
      const lines: string[] = []
      if (a !== undefined) for (let i = 0; i < a.length; i++) lines.push(a.getLine(i)?.translateToString(true) ?? '')
      return { type: a?.type ?? '', lines }
    })
    const numbers = (
      await win.locator('[data-testid="gutter-cell"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-gutter-n') ?? ''))
    )
      .filter((x) => x !== '')
      .map(Number)
    return { type: info.type, lines: info.lines, numbers }
  }

  // 进入备用屏
  await expect.poll(async () => (await read()).type, { timeout: 15_000 }).toBe('alternate')
  expect((await read()).numbers).toEqual([])

  // 退出备用屏：原内容恢复，且只有有内容的行才编号（空行不编号）
  await expect.poll(async () => (await read()).type, { timeout: 15_000 }).toBe('normal')
  const after = await read()
  expect(after.lines.join('\n')).toContain('PRE-LINE-1')
  const nonEmpty = after.lines.filter((l) => l !== '').length
  expect(after.numbers.length).toBe(nonEmpty)
  expect(after.numbers).toEqual(Array.from({ length: nonEmpty }, (_, i) => i + 1))

  await app.close()
  await server.close()
})
