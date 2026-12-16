import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const sshHost = process.env['COTERM_SSH_HOST']
const sshPort = process.env['COTERM_SSH_PORT'] ?? '22'
const sshUser = process.env['COTERM_SSH_USER'] ?? ''
const sshPass = process.env['COTERM_SSH_PASS'] ?? ''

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
 * 真实 SSH 端到端（默认跳过）：走完整 UI 链路
 * 对话框填表 → 连接（信任主机指纹）→ xterm 输入命令 → 真实 shell 执行 → 结果回显。
 * 用 shell 展开的唯一标记区分"回显命令"与"真实执行"。
 */
test.skip(sshHost === undefined || sshUser === '' || sshPass === '', '需要 COTERM_SSH_HOST/USER/PASS')

test('真实 SSH：UI 连接宿主机并执行命令，结果回读到终端', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'realssh-')),
    } as Record<string, string>,
  })
  const win = await app.firstWindow()

  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('协议').selectOption('ssh')
  await dlg.getByLabel('主机', { exact: true }).fill(sshHost as string)
  await dlg.getByLabel('端口').fill(sshPort)
  await dlg.getByLabel('用户名').fill(sshUser)
  await dlg.getByLabel('密码', { exact: true }).fill(sshPass)
  // SSH 必须显式信任主机指纹，否则按设计拒连
  await dlg.getByTestId('session-trust-hostkey').check()
  await dlg.getByRole('button', { name: '保存并连接' }).click()

  await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20_000 })
  // 登录成功：出现 shell 提示符（root@<host> ... #）
  await expect.poll(async () => bufferText(win), { timeout: 40_000 }).toContain('root@')

  // 真实执行一条带唯一标记的命令；$(echo 1) 在回显里是字面量，执行结果是 COTERM_UI_OK_1
  await win.locator('[data-testid="screen"]').click()
  await win.keyboard.type('echo COTERM_UI_OK_$(echo 1)')
  await win.keyboard.press('Enter')
  await expect.poll(async () => bufferText(win), { timeout: 20_000 }).toContain('COTERM_UI_OK_1')

  await app.close()
})
