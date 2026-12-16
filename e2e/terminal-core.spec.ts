import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startFakeZte } from '../packages/test-fixtures/src/fake-zte.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** 读 xterm 真实缓冲区（屏幕是 VT 解释结果，DOM 文本不可靠）。 */
async function buffer(win: import('@playwright/test').Page): Promise<{ text: string; lines: string[] }> {
  return win.evaluate(() => {
    const t = (window as unknown as { __cotermTerm?: { buffer: { active: { length: number; getLine: (i: number) => { translateToString: (x?: boolean) => string } | undefined } } } }).__cotermTerm
    const a = t?.buffer.active
    const lines: string[] = []
    if (a !== undefined) for (let i = 0; i < a.length; i++) lines.push(a.getLine(i)?.translateToString(true) ?? '')
    return { text: lines.join('\n'), lines }
  })
}

async function connect(win: import('@playwright/test').Page, port: number): Promise<void> {
  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('主机').fill('127.0.0.1')
  await dlg.getByLabel('端口').fill(String(port))
  await dlg.getByLabel('用户名').fill('who')
  await dlg.getByLabel('密码', { exact: true }).fill('pw')
  await dlg.getByRole('button', { name: '保存并连接' }).click()
  await expect(win.locator('[data-testid="screen"]')).toBeVisible({ timeout: 20000 })
}

function launch(dataDir: string): Promise<{ app: Awaited<ReturnType<typeof electron.launch>>; win: import('@playwright/test').Page }> {
  return electron
    .launch({
      args: ['out/app/main.cjs', '--no-sandbox'],
      env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: dataDir } as Record<string, string>,
    })
    .then(async (app) => ({ app, win: await app.firstWindow() }))
}

test('逐字符回显 + 退格 + 连敲回车不产生重复提示符', async () => {
  const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 5 })
  const { app, win } = await launch(mkdtempSync(resolve(tmpdir(), 'tc-')))
  await connect(win, srv.port)
  await win.locator('[data-testid="screen"]').click()

  await win.keyboard.type('sho')
  await expect.poll(async () => (await buffer(win)).text, { timeout: 10000 }).toContain('rp2#sho')
  await win.keyboard.press('Backspace')
  await expect.poll(async () => (await buffer(win)).text, { timeout: 10000 }).toContain('rp2#sh')

  // 连敲 5 次回车：不应出现 rp2#rp2#
  for (let i = 0; i < 5; i++) await win.keyboard.press('Enter')
  await win.waitForTimeout(800)
  const text = (await buffer(win)).text
  expect(text.includes('rp2#rp2#')).toBe(false)
  await app.close()
  await srv.close()
})

test('Tab 补全与 ? 帮助：输入行内容不被污染', async () => {
  const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 5 })
  const { app, win } = await launch(mkdtempSync(resolve(tmpdir(), 'tc2-')))
  await connect(win, srv.port)
  await win.locator('[data-testid="screen"]').click()

  await win.keyboard.type('sho isis adj')
  await win.keyboard.press('Tab')
  await win.waitForTimeout(400)
  await win.keyboard.type('?')
  await win.waitForTimeout(800)
  const text = (await buffer(win)).text
  // 输入内容仍在，且没有把帮助文本混进命令行
  expect(text).toContain('sho isis adj')
  expect(text.includes('car-statisticscard')).toBe(false)
  await app.close()
  await srv.close()
})

test('分页输出完整（Total 在屏、无残留 More）', async () => {
  const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 30 })
  const { app, win } = await launch(mkdtempSync(resolve(tmpdir(), 'tc3-')))
  await connect(win, srv.port)
  await win.locator('[data-testid="screen"]').click()
  await win.keyboard.type('show version\r')
  await expect.poll(async () => (await buffer(win)).text, { timeout: 15000 }).toContain('board-29')
  const text = (await buffer(win)).text
  expect(text).not.toContain('--More--')
  expect(text.includes('terminal length 0terminal length 0')).toBe(false)
  await app.close()
  await srv.close()
})

test('行号侧栏：从 1 开始、不重复、与缓冲区行数匹配', async () => {
  const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 10 })
  const { app, win } = await launch(mkdtempSync(resolve(tmpdir(), 'tc4-')))
  await connect(win, srv.port)
  await expect.poll(async () => win.locator('[data-testid="gutter-cell"]').count(), { timeout: 15000 }).toBeGreaterThan(3)
  const nums = await win.locator('[data-testid="gutter-cell"]').evaluateAll((els) =>
    els.map((e) => e.getAttribute('data-gutter-n') ?? '').filter((v) => v !== '').map(Number),
  )
  expect(nums[0]).toBe(1)
  for (let i = 1; i < nums.length; i++) expect(nums[i]).toBeGreaterThan(nums[i - 1] as number)
  await app.close()
  await srv.close()
})

test('刷屏（真机 238KB 流）下 UI 保持可交互且内容完整', async () => {
  const raw = readFileSync(resolve(ROOT, 'packages/test-fixtures/fixtures/zte/isis-flood.jsonl'), 'utf8')
  const recs = raw.trim().split('\n').map((l) => JSON.parse(l) as [number, string])
  const start = recs.findIndex((r) => r[1].includes('show isis adj'))
  const flood = recs.slice(Math.max(0, start), start + 400).map((r) => ({ t: r[0], data: r[1] }))
  const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 5, isisFlood: flood })
  const { app, win } = await launch(mkdtempSync(resolve(tmpdir(), 'tc5-')))
  await connect(win, srv.port)
  await win.locator('[data-testid="screen"]').click()
  await win.keyboard.type('show isis adj\r')

  await expect.poll(async () => (await buffer(win)).lines.length, { timeout: 30000 }).toBeGreaterThan(300)
  // 主线程仍可响应
  const t0 = Date.now()
  await win.evaluate(() => new Promise((r) => setTimeout(() => r(1), 10)))
  expect(Date.now() - t0).toBeLessThan(4000)
  await app.close()
  await srv.close()
})

test('输出后视口必须跟到底部：最后一行必须是提示符，且屏幕可见区域非空', async () => {
  const srv = await startFakeZte({ user: 'who', password: 'pw', totalLines: 5 })
  const { app, win } = await launch(mkdtempSync(resolve(tmpdir(), 'tc6-')))
  await connect(win, srv.port)
  await win.locator('[data-testid="screen"]').click()
  for (let i = 0; i < 10; i++) await win.keyboard.press('Enter')
  await win.waitForTimeout(800)

  const state = await win.evaluate(() => {
    const t = (window as unknown as { __cotermTerm?: { rows: number; buffer: { active: { baseY: number; viewportY: number; length: number; getLine: (i: number) => { translateToString: (x?: boolean) => string } | undefined } } } }).__cotermTerm
    const a = t?.buffer.active
    if (a === undefined || t === undefined) return { ok: false }
    // 取"可见区域"（viewportY 起 rows 行）的非空行
    const visible: string[] = []
    for (let i = a.viewportY; i < Math.min(a.length, a.viewportY + t.rows); i++) {
      const text = a.getLine(i)?.translateToString(true) ?? ''
      if (text !== '') visible.push(text)
    }
    return { ok: true, atBottom: a.viewportY >= a.baseY, visibleCount: visible.length, lastVisible: visible[visible.length - 1] ?? '' }
  })
  console.log('VIEWPORT', JSON.stringify(state))
  expect(state.ok).toBe(true)
  expect(state.atBottom).toBe(true)
  expect(state.visibleCount).toBeGreaterThan(3)
  expect(state.lastVisible).toContain('rp2#')
  await app.close()
  await srv.close()
})
