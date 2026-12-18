import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

async function newLocal(win: Awaited<ReturnType<Awaited<ReturnType<typeof electron.launch>>['firstWindow']>>, name: string): Promise<void> {
  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('名称').fill(name)
  await dlg.getByLabel('协议').selectOption('local')
  await dlg.getByRole('button', { name: '保存并连接' }).click()
  await expect(win.locator('[data-testid="screen"]').last()).toBeVisible({ timeout: 20_000 })
}

test('拖拽标签到终端区任意位置 → 分屏（两窗格）', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'drag-')),
    } as Record<string, string>,
  })
  try {
    const win = await app.firstWindow()

    await newLocal(win, '本地A')
    await newLocal(win, '本地B')
    await expect(win.getByTestId('tab')).toHaveCount(2)

    // 激活 A（第 1 个标签），再把 B（第 2 个标签）拖到终端区中部：不要求精确贴边也应触发分屏
    await win.getByTestId('tab').nth(0).click()
    await win.waitForTimeout(200)
    const content = win.getByTestId('tab-content')
    const cb = await content.boundingBox()
    const sb = await win.getByTestId('tab').nth(1).boundingBox()
    expect(cb).not.toBeNull()
    expect(sb).not.toBeNull()
    for (let attempt = 0; attempt < 2; attempt++) {
      await win.mouse.move((sb?.x ?? 0) + (sb?.width ?? 0) / 2, (sb?.y ?? 0) + (sb?.height ?? 0) / 2)
      await win.mouse.down()
      await win.mouse.move((cb?.x ?? 0) + (cb?.width ?? 0) / 2, (cb?.y ?? 0) + (cb?.height ?? 0) / 2, { steps: 12 })
      await win.mouse.up()
      if ((await win.getByTestId('pane-split').count()) > 0) break
      await win.waitForTimeout(300)
    }

    await expect(win.getByTestId('pane-split')).toHaveCount(1, { timeout: 8_000 })
    await expect(win.getByTestId('tab')).toHaveCount(1)
    await expect(win.getByTestId('pane-title')).toHaveCount(2)
    await expect(win.locator('[data-testid="screen"]')).toHaveCount(2)

    // 分屏窄窗格里打开下拉菜单：菜单必须完整在视口内且可点击（Portal 修复遮挡）
    await win.getByTestId('pane-menu-tools').first().click()
    const menu = win.getByTestId('pane-menu-tools-menu')
    await expect(menu).toBeVisible()
    const vp = await win.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }))
    const mb = await menu.boundingBox()
    expect(mb).not.toBeNull()
    expect(mb?.x ?? -1).toBeGreaterThanOrEqual(0)
    expect(mb?.y ?? -1).toBeGreaterThanOrEqual(0)
    expect((mb?.x ?? 0) + (mb?.width ?? 0)).toBeLessThanOrEqual(vp.w + 1)
    expect((mb?.y ?? 0) + (mb?.height ?? 0)).toBeLessThanOrEqual(vp.h + 1)
    await win.getByTestId('pane-diagnose').click()
    await expect(win.getByTestId('diag-panel')).toBeVisible()
    await win.getByTestId('diag-panel').getByRole('button', { name: '关闭' }).click()

    // 每个窗格都有自己的关闭按钮；关闭一个只影响该窗格
    await expect(win.getByTestId('pane-close')).toHaveCount(2)
    await win.getByTestId('pane-close').first().click()
    await expect(win.getByTestId('pane-title')).toHaveCount(1)
    await expect(win.getByTestId('tab')).toHaveCount(1)
    await expect(win.locator('[data-testid="screen"]')).toHaveCount(1)
    await expect(win.getByTestId('pane-close')).toHaveCount(1)
  } finally {
    await app.close()
  }
})

test('分屏窗格可拖出成独立标签；分屏后新开会话独立成标签，切换标签保留分屏', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'drag-tabs-')),
    } as Record<string, string>,
  })
  try {
    const win = await app.firstWindow()

    await newLocal(win, '本地A')
    await newLocal(win, '本地B')
    await expect(win.getByTestId('tab')).toHaveCount(2)

    const dragTabToContentRight = async (tabIndex: number): Promise<void> => {
      const content = win.getByTestId('tab-content')
      const cb = await content.boundingBox()
      const sb = await win.getByTestId('tab').nth(tabIndex).boundingBox()
      expect(cb).not.toBeNull()
      expect(sb).not.toBeNull()
      for (let attempt = 0; attempt < 2; attempt++) {
        await win.mouse.move((sb?.x ?? 0) + (sb?.width ?? 0) / 2, (sb?.y ?? 0) + (sb?.height ?? 0) / 2)
        await win.mouse.down()
        await win.mouse.move((cb?.x ?? 0) + (cb?.width ?? 0) - 24, (cb?.y ?? 0) + 80, { steps: 12 })
        await win.mouse.up()
        if ((await win.locator('[data-testid="pane-split"]:visible').count()) > 0) break
        await win.waitForTimeout(300)
      }
      await expect(win.locator('[data-testid="pane-split"]:visible')).toHaveCount(1, { timeout: 8_000 })
    }

    // A + B 合并成一个左右分屏标签
    await win.getByTestId('tab').nth(0).click()
    await win.waitForTimeout(200)
    await dragTabToContentRight(1)
    await expect(win.getByTestId('tab')).toHaveCount(1)
    await expect(win.locator('[data-testid="pane-title"]:visible')).toHaveCount(2)

    // 拖拽分屏窗格标题到标签栏 → 分离成独立标签页
    const titleBox = await win.locator('[data-testid="pane-title"]:visible').first().boundingBox()
    const tabBarBox = await win.getByTestId('tab-bar').boundingBox()
    expect(titleBox).not.toBeNull()
    expect(tabBarBox).not.toBeNull()
    await win.mouse.move((titleBox?.x ?? 0) + (titleBox?.width ?? 0) / 2, (titleBox?.y ?? 0) + (titleBox?.height ?? 0) / 2)
    await win.mouse.down()
    await win.mouse.move((tabBarBox?.x ?? 0) + (tabBarBox?.width ?? 0) - 20, (tabBarBox?.y ?? 0) + (tabBarBox?.height ?? 0) / 2, { steps: 16 })
    await win.mouse.up()
    await expect(win.getByTestId('tab')).toHaveCount(2, { timeout: 8_000 })
    await expect(win.getByTestId('tab').nth(1)).toHaveAttribute('data-active', '1')
    await expect(win.locator('[data-testid="pane-split"]:visible')).toHaveCount(0)
    await expect(win.locator('[data-testid="pane-title"]:visible')).toHaveCount(1)

    // 分离后的终端仍可正常交互
    await win.locator('[data-testid="screen"]:visible').click()
    await win.keyboard.type('echo DETACH_OK\r')
    await expect.poll(async () => win.locator('[data-testid="screen"]:visible').innerText(), { timeout: 10_000 }).toContain('DETACH_OK')

    // 再次把两个标签拖成一个分屏标签，然后新开会话：新会话必须是独立的新标签，不破坏已有分屏
    await win.getByTestId('tab').nth(0).click()
    await win.waitForTimeout(200)
    await dragTabToContentRight(1)
    await expect(win.getByTestId('tab')).toHaveCount(1)
    await expect(win.locator('[data-testid="pane-split"]:visible')).toHaveCount(1)

    await newLocal(win, '本地C')
    await expect(win.getByTestId('tab')).toHaveCount(2)
    await expect(win.getByTestId('tab').nth(1)).toHaveAttribute('data-active', '1')
    await expect(win.locator('[data-testid="pane-split"]:visible')).toHaveCount(0)
    await expect(win.locator('[data-testid="pane-title"]:visible')).toHaveCount(1)

    // 切换标签：分屏标签的布局与内容保持，切到新标签时只显示新标签
    await win.getByTestId('tab').nth(0).click()
    await expect(win.getByTestId('tab').nth(0)).toHaveAttribute('data-active', '1')
    await expect(win.locator('[data-testid="pane-split"]:visible')).toHaveCount(1)
    await expect(win.locator('[data-testid="pane-title"]:visible')).toHaveCount(2)

    await win.getByTestId('tab').nth(1).click()
    await expect(win.getByTestId('tab').nth(1)).toHaveAttribute('data-active', '1')
    await expect(win.locator('[data-testid="pane-split"]:visible')).toHaveCount(0)
    await expect(win.locator('[data-testid="pane-title"]:visible')).toHaveCount(1)

    await win.getByTestId('tab').nth(0).click()
    await expect(win.locator('[data-testid="pane-split"]:visible')).toHaveCount(1)
    await expect(win.locator('[data-testid="pane-title"]:visible')).toHaveCount(2)
  } finally {
    await app.close()
  }
})

test('标签拖拽交换位置判定放宽：不精确贴边也能交换', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'drag-order-')),
    } as Record<string, string>,
  })
  try {
    const win = await app.firstWindow()
    await newLocal(win, '本地A')
    await newLocal(win, '本地B')
    const tabs = win.getByTestId('tab')
    await expect(tabs).toHaveCount(2)
    await expect(tabs.nth(0)).toContainText('本地A')
    await expect(tabs.nth(1)).toContainText('本地B')

    const swapByDrag = async (from: number, to: number): Promise<void> => {
      const fromBox = await tabs.nth(from).boundingBox()
      const toBox = await tabs.nth(to).boundingBox()
      expect(fromBox).not.toBeNull()
      expect(toBox).not.toBeNull()
      await win.mouse.move((fromBox?.x ?? 0) + (fromBox?.width ?? 0) * 0.3, (fromBox?.y ?? 0) + (fromBox?.height ?? 0) / 2)
      await win.mouse.down()
      await win.mouse.move((toBox?.x ?? 0) + (toBox?.width ?? 0) * 0.5, (toBox?.y ?? 0) + (toBox?.height ?? 0) / 2, { steps: 12 })
      await win.mouse.up()
    }

    await swapByDrag(0, 1)
    await expect(tabs.nth(0)).toContainText('本地B')
    await expect(tabs.nth(1)).toContainText('本地A')

    await swapByDrag(1, 0)
    await expect(tabs.nth(0)).toContainText('本地A')
    await expect(tabs.nth(1)).toContainText('本地B')
  } finally {
    await app.close()
  }
})
