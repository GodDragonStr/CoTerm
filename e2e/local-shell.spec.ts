import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('本地终端：启动本机 shell 并执行命令', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'local-')),
    } as Record<string, string>,
  })
  const win = await app.firstWindow()

  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('名称').fill('本地终端 E2E')
  await dlg.getByLabel('协议').selectOption('local')
  await dlg.getByRole('button', { name: '保存并连接' }).click()

  const screen = win.locator('[data-testid="screen"]')
  await expect(screen).toBeVisible({ timeout: 20_000 })
  await win.waitForTimeout(1200)
  await screen.click()
  await win.keyboard.type('echo coterm-local-ok\r')
  await expect
    .poll(async () => win.getByTestId('screen').innerText(), { timeout: 10_000 })
    .toContain('coterm-local-ok')

  // 应为 zsh（带 oh-my-zsh/高亮/建议能力），且提示符显示当前路径
  await win.keyboard.type('echo ZSH=$ZSH_VERSION\r')
  await expect.poll(async () => win.getByTestId('screen').innerText(), { timeout: 10_000 }).toContain('ZSH=5.')
  await win.keyboard.type('cd /tmp\r')
  await expect.poll(async () => win.getByTestId('screen').innerText(), { timeout: 10_000 }).toContain(':/tmp')

  await app.close()
})
