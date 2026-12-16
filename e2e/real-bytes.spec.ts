import { _electron as electron, expect, test } from '@playwright/test'
import { createServer, type Server } from 'node:net'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** 用真机抓到的字节流当"设备"，验证渲染层不产生残片。 */
function startRawServer(bytes: Buffer): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((res) => {
    const server: Server = createServer((socket) => {
      socket.on('error', () => undefined)
      // 先走一遍 telnet 登录（否则 transport 会等待 Username 超时），
      // 登录成功后把真机抓到的字节原样吐出来。
      let stage: 'user' | 'pass' | 'done' = 'user'
      socket.write('Username:')
      socket.on('data', () => {
        if (stage === 'user') {
          stage = 'pass'
          socket.write('Password:')
          return
        }
        if (stage === 'pass') {
          stage = 'done'
          socket.write('\r\n')
          socket.write(bytes)
        }
      })
    })
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port
      res({
        port,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done())
          }),
      })
    })
  })
}

test('真机字节回放：必须出现提示符文本，且不得有任何"单字符重复"残片', async () => {
  const raw = readFileSync(resolve(ROOT, 'packages/test-fixtures/fixtures/ssh/login-linux.jsonl'), 'utf8')
  const bytes = Buffer.from((JSON.parse(raw.trim().split('\n')[0] as string) as { b64: string }).b64, 'base64')
  const srv = await startRawServer(bytes)

  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'rb-')) } as Record<string, string>,
  })
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1000, height: 700 })
  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('主机', { exact: true }).fill('127.0.0.1')
  await dlg.getByLabel('端口', { exact: true }).fill(String(srv.port))
  await dlg.getByLabel('用户名', { exact: true }).fill('root')
  await dlg.getByLabel('密码', { exact: true }).fill('x')
  await dlg.getByRole('button', { name: '保存并连接' }).click()
  await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20000 })
  await win.waitForTimeout(1500)

  const lines = await win.evaluate(() => {
    const t = (window as unknown as { __cotermTerm?: { buffer: { active: { length: number; getLine: (i: number) => { translateToString: (x?: boolean) => string } | undefined } } } }).__cotermTerm
    const a = t?.buffer.active
    const out: string[] = []
    if (a !== undefined) for (let i = 0; i < a.length; i++) out.push(a.getLine(i)?.translateToString(true) ?? '')
    return out
  })
  const nonEmpty = lines.filter((l) => l.trim() !== '')
  console.log('LINES_SAMPLE', JSON.stringify(nonEmpty.slice(0, 6)))
  console.log('LINES_COUNT', lines.length, nonEmpty.length)

  // 1) 必须能看到真实提示符与命令回显
  expect(nonEmpty.join('\n')).toContain('[root@vm64 ~]# ls')
  expect(nonEmpty.join('\n')).toContain('config')

  // 2) 关键判定：任何"同一字符连续 ≥6 次"的行都算残片（5555/8888/pppp/ffff 这一族）
  const garbage = nonEmpty.filter((l) => /^(.)\1{5,}$/.test(l.trim()))
  console.log('GARBAGE', JSON.stringify(garbage))
  expect(garbage).toEqual([])

  await app.close()
  await srv.close()
})
