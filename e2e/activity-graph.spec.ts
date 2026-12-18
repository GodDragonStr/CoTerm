import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('工程活动图谱：多会话泳道 / 意图 / 节点关系 / 详情', async () => {
  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: resolve(ROOT, '.cache/home'),
      XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'),
      XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'),
      COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'activity-')),
    } as Record<string, string>,
  })
  try {
    const win = await app.firstWindow()

    await win.getByTestId('device-new').click()
    const dlg = win.getByTestId('device-editor')
    await dlg.getByLabel('名称').fill('图谱设备')
    await dlg.getByLabel('协议').selectOption('local')
    await dlg.getByRole('button', { name: '保存并连接' }).click()
    const screen = win.locator('[data-testid="screen"]')
    await expect(screen).toBeVisible({ timeout: 20_000 })
    await win.waitForTimeout(1000)
    await screen.click()
    await win.keyboard.type('echo ACTIVITY_ONE\r')
    await win.waitForTimeout(400)
    await win.keyboard.type('ls /tmp\r')
    await win.waitForTimeout(400)
    await win.keyboard.type('ping -c 1 127.0.0.1\r')
    await win.waitForTimeout(900)

    // 第二个本地会话 → 验证多会话泳道
    await win.getByTestId('device-new').click()
    const dlg2 = win.getByTestId('device-editor')
    await dlg2.getByLabel('名称').fill('图谱设备B')
    await dlg2.getByLabel('协议').selectOption('local')
    await dlg2.getByRole('button', { name: '保存并连接' }).click()
    const screen2 = win.locator('[data-testid="screen"]').last()
    await expect(screen2).toBeVisible({ timeout: 20_000 })
    await win.waitForTimeout(900)
    await screen2.click()
    await win.keyboard.type('echo SECOND_LANE\r')
    await win.waitForTimeout(600)

    await win.getByTestId('trajectory-toggle').click()
    await expect(win.getByTestId('trajectory-panel')).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('trajectory-view-graph').click()
    await expect(win.getByTestId('trajectory-graph')).toBeVisible({ timeout: 10_000 })
    await expect(win.getByTestId('activity-view')).toBeVisible({ timeout: 10_000 })
    // 新视图切换控件与统计/图例
    await expect(win.getByTestId('activity-view-switch')).toBeVisible()
    await expect(win.getByTestId('activity-view-switch').getByTestId('activity-view-swimlanes')).toBeVisible()
    await expect(win.getByTestId('activity-view-switch').getByTestId('activity-view-graph')).toBeVisible()
    await expect(win.getByTestId('activity-stats')).toBeVisible()
    await expect(win.getByTestId('activity-legend')).toContainText('命令')
    await expect.poll(async () => win.getByTestId('swimlane').count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(2)
    await expect(win.getByTestId('activity-view')).not.toContainText('暂无活动数据')
    await expect.poll(async () => win.getByTestId('swimlane-item').count(), { timeout: 10_000 }).toBeGreaterThan(0)
    await expect.poll(async () => win.getByTestId('intent-chip').count(), { timeout: 10_000 }).toBeGreaterThan(0)

    // 点选活动项 → 详情含 时间/操作者/上下文/操作
    await win.getByTestId('swimlane-item').first().click({ force: true })
    const detail = win.getByTestId('activity-detail')
    await expect(detail).toContainText('操作者')
    await expect(detail).toContainText('上下文')
    await expect(detail).toContainText('操作')

    // 图谱视图：节点与关系
    await win.getByTestId('activity-view-graph').click()
    await expect(win.getByTestId('activity-graph')).toBeVisible()
    await expect.poll(async () => win.getByTestId('graph-node').count(), { timeout: 10_000 }).toBeGreaterThan(0)
    await expect.poll(async () => win.getByTestId('graph-edge').count(), { timeout: 10_000 }).toBeGreaterThan(0)
    await win.getByTestId('graph-node').first().click()
    await expect(win.getByTestId('activity-detail')).toContainText('时间')
  } finally {
    await app.close()
  }
})
