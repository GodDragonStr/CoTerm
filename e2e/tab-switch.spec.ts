import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('Alt+[ / Alt+] 切换标签，并保持/恢复分屏焦点', async () => {
  // 清理共享 Electron localStorage 中的快捷键测试残留，保证默认快捷键
  rmSync(resolve(ROOT, '.cache/xdg-config/Electron/Local Storage'), { recursive: true, force: true })
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'tabs-')),
    } as Record<string, string>,
  })
  try {
    const win = await app.firstWindow()
    const newLocal = async (name: string): Promise<void> => {
      await win.getByTestId('device-new').click()
      const dlg = win.getByTestId('device-editor')
      await dlg.getByLabel('名称').fill(name)
      await dlg.getByLabel('协议').selectOption('local')
      await dlg.getByRole('button', { name: '保存并连接' }).click()
      await expect(win.locator('[data-testid="screen"]').last()).toBeVisible({ timeout: 20_000 })
    }
    const pressAltBracket = async (key: '[' | ']'): Promise<void> => {
      await win.evaluate((k) => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k === '[' ? 'BracketLeft' : 'BracketRight', altKey: true, bubbles: true }))
      }, key)
    }

    await newLocal('标签A')
    await newLocal('标签B')
    await expect(win.getByTestId('tab')).toHaveCount(2)
    await expect(win.getByTestId('tab').nth(1)).toHaveAttribute('data-active', '1')

    // 从终端输入框派发 Alt+[ / Alt+]：必须在捕获阶段被拦截（不发给 shell）并切换标签
    const pressOnTerminal = async (key: '[' | ']'): Promise<void> => {
      await win.evaluate((k) => {
        const ta = document.querySelector('.xterm-helper-textarea') as HTMLElement | null
        const init = { key: k, code: k === '[' ? 'BracketLeft' : 'BracketRight', altKey: true, bubbles: true, cancelable: true }
        ;(ta ?? window).dispatchEvent(new KeyboardEvent('keydown', init))
      }, key)
    }
    await win.locator('[data-testid="screen"]').last().click()
    await pressOnTerminal('[')
    await expect(win.getByTestId('tab').nth(0)).toHaveAttribute('data-active', '1')
    await pressOnTerminal(']')
    await expect(win.getByTestId('tab').nth(1)).toHaveAttribute('data-active', '1')
    await pressOnTerminal('[')
    await expect(win.getByTestId('tab').nth(0)).toHaveAttribute('data-active', '1')
    await win.waitForTimeout(200)
    const screenText = await win.getByTestId('screen').innerText()
    expect(screenText.includes('[')).toBe(false)
    expect(screenText.includes(']')).toBe(false)

    // 重置到标签 B 再验证循环切换
    await win.getByTestId('tab').nth(1).click()
    // Alt+[ 切到 A，Alt+] 切到 B
    await pressAltBracket('[')
    await expect(win.getByTestId('tab').nth(0)).toHaveAttribute('data-active', '1')
    await pressAltBracket(']')
    await expect(win.getByTestId('tab').nth(1)).toHaveAttribute('data-active', '1')
    await pressAltBracket('[')
    await expect(win.getByTestId('tab').nth(0)).toHaveAttribute('data-active', '1')

    // 在 A 中分屏（上下），然后切到 B 再切回 A：分屏与焦点保留
    await win.keyboard.press('Control+Shift+D')
    await expect(win.getByTestId('pane-split')).toHaveCount(1)
    await expect(win.locator('[data-pane-id][data-focused="1"]')).toHaveCount(1)
    await pressAltBracket(']')
    await expect(win.getByTestId('tab').nth(1)).toHaveAttribute('data-active', '1')
    await pressAltBracket('[')
    await expect(win.getByTestId('tab').nth(0)).toHaveAttribute('data-active', '1')
    await expect(win.getByTestId('pane-split')).toHaveCount(1)
    await expect(win.locator('[data-pane-id][data-focused="1"]')).toHaveCount(1)

    // 切回后键盘焦点回到该终端：输入命令能回显
    await win.waitForTimeout(400)
    await win.keyboard.type('echo TAB_SWITCH_OK\r')
    await expect.poll(async () => win.getByTestId('screen').innerText(), { timeout: 10_000 }).toContain('TAB_SWITCH_OK')
  } finally {
    await app.close()
  }
})
