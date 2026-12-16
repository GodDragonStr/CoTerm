import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const host = process.env['COTERM_SSH_HOST']
const port = process.env['COTERM_SSH_PORT'] ?? '22'
const user = process.env['COTERM_SSH_USER'] ?? ''
const pass = process.env['COTERM_SSH_PASS'] ?? ''
test.skip(host === undefined || user === '' || pass === '', '需要 COTERM_SSH_*')

test('SFTP 面板确实指向该会话主机（终端 touch 的文件能在面板看到）', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'sftp-ui-')),
    } as Record<string, string>,
  })
  const win = await app.firstWindow()

  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('协议').selectOption('ssh')
  await dlg.getByLabel('主机', { exact: true }).fill(host as string)
  await dlg.getByLabel('端口').fill(port)
  await dlg.getByLabel('用户名').fill(user)
  await dlg.getByLabel('密码', { exact: true }).fill(pass)
  await dlg.getByTestId('session-trust-hostkey').check()
  // 默认远端目录设为 /tmp：面板一打开就在 /tmp，避免路径输入框的时序问题
  await dlg.getByTestId('session-sftpdir').fill('/tmp')
  await dlg.getByRole('button', { name: '保存并连接' }).click()

  const screen = win.locator('[data-testid="screen"]')
  await expect(screen).toBeVisible({ timeout: 20_000 })

  // 在终端所在主机上创建一个唯一文件
  // 等 shell 就绪（提示符），再用 && echo 确认探针文件确实创建成功
  await expect.poll(async () => screen.innerText(), { timeout: 15_000 }).toMatch(/[$#%]\s*$/)
  const probe = `coterm-sftp-proof-${Date.now()}`
  const okMark = `PROBE_OK_${Date.now()}`
  await screen.click()
  await win.keyboard.type(`touch /tmp/${probe} && echo ${okMark}\r`)
  await expect.poll(async () => screen.innerText(), { timeout: 10_000 }).toContain(okMark)

  // 打开 SFTP 面板：标题应显示该会话的目标主机
  await win.getByTestId('pane-menu-tools').click()
  await win.getByTestId('pane-files').click()
  await expect(win.getByTestId('file-panel')).toBeVisible({ timeout: 10_000 })
  await expect(win.getByTestId('file-target')).toContainText(`${user}@${host}:${port}`)

  // 进入 /tmp，必须能看到刚才在终端里创建的文件 → 证明同一台机器
  const countProbe = async (): Promise<number> => win.getByTestId('file-row').filter({ hasText: probe }).count()
  for (let i = 0; i < 10 && (await countProbe()) === 0; i++) {
    await win.getByTestId('file-refresh').click()
    await win.waitForTimeout(300)
  }
  await expect.poll(countProbe, { timeout: 15_000 }).toBeGreaterThan(0)

  // 清理：终端删除探针文件
  await screen.click()
  await win.keyboard.type(`rm -f /tmp/${probe}\r`)
  await win.waitForTimeout(300)

  await app.close()
})
