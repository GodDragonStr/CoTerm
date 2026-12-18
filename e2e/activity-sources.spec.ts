import { _electron as electron, expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

test('多源工程活动图谱：Git / Dagu / PostgreSQL 泳道、图谱节点与来源筛选', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'activity-src-'))
  mkdirSync(join(tmp, 'config'), { recursive: true })
  mkdirSync(join(tmp, 'cache'), { recursive: true })
  const dataDir = join(tmp, 'data')
  mkdirSync(dataDir, { recursive: true })

  // 真实 Git 仓库
  const repo = join(tmp, 'repo')
  mkdirSync(repo, { recursive: true })
  execFileSync('git', ['-C', repo, 'init', '-q'])
  execFileSync('git', ['-C', repo, 'config', 'user.email', 'dev@example.com'])
  execFileSync('git', ['-C', repo, 'config', 'user.name', 'CoTerm Dev'])
  writeFileSync(join(repo, 'README.md'), 'hello\n')
  execFileSync('git', ['-C', repo, 'add', '.'])
  execFileSync('git', ['-C', repo, 'commit', '-q', '-m', 'feat: activity sources'])

  // 假 Dagu HTTP API
  const daguRuns = [
    {
      name: 'deploy-lab',
      dagRunId: 'run-001',
      startedAt: new Date(Date.now() - 4000).toISOString(),
      finishedAt: new Date(Date.now() - 2500).toISOString(),
      statusLabel: 'succeeded',
      triggerType: 'manual',
      workerId: 'local',
    },
  ]
  const daguServer = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ dagRuns: daguRuns }))
  })
  await new Promise<void>((resolve) => daguServer.listen(0, '127.0.0.1', () => resolve()))
  const daguAddr = daguServer.address()
  const daguPort = typeof daguAddr === 'object' && daguAddr !== null ? daguAddr.port : 0

  // 假 psql：返回 JSON 行集合（验证 PostgreSQL 采集器与 UI 全链路）
  const fakePsql = join(tmp, 'fake-psql.sh')
  const pgRow = {
    t: Date.now() - 1000,
    operation: 'SELECT',
    label: 'select * from jobs',
    actor: 'psql',
    ref: '4242',
    database: 'coterm',
    status: 'active',
    duration_ms: 12,
  }
  writeFileSync(fakePsql, `#!/bin/sh\ncat <<'EOF'\n${JSON.stringify([pgRow])}\nEOF\n`, 'utf8')
  chmodSync(fakePsql, 0o755)

  writeFileSync(
    join(dataDir, 'activity-sources.json'),
    JSON.stringify({
      git: { repos: [repo] },
      dagu: { baseUrl: `http://127.0.0.1:${daguPort}` },
      postgres: { dsn: 'postgresql://user@localhost/coterm', psqlPath: fakePsql },
    }),
    'utf8',
  )

  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: {
      ...process.env,
      HOME: tmp,
      XDG_CONFIG_HOME: join(tmp, 'config'),
      XDG_CACHE_HOME: join(tmp, 'cache'),
      COTERM_DATA_DIR: dataDir,
      COTERM_DISABLE_MCP: '1',
    } as Record<string, string>,
  })
  try {
    const win = await app.firstWindow()
    await win.setViewportSize({ width: 1200, height: 800 })
    await win.getByTestId('trajectory-toggle').click()
    await expect(win.getByTestId('trajectory-panel')).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('trajectory-view-graph').click()
    await expect(win.getByTestId('activity-view')).toBeVisible({ timeout: 10_000 })
    await expect.poll(async () => win.getByTestId('activity-sources').innerText(), { timeout: 15_000 }).toContain('Git')
    const sourcesText = await win.getByTestId('activity-sources').innerText()
    expect(sourcesText).toContain('Dagu')
    expect(sourcesText).toContain('PostgreSQL')
    expect(sourcesText).not.toContain('不可用')

    await expect.poll(async () => win.getByTestId('swimlane').count(), { timeout: 10_000 }).toBe(3)
    const lanesText = (await win.getByTestId('swimlanes').textContent()) ?? ''
    expect(lanesText).toContain(`Git · ${basename(repo)}`)
    expect(lanesText).toContain('Dagu · deploy-lab')
    expect(lanesText).toContain('PostgreSQL · coterm')

    // 来源筛选：只看 Git
    await win.getByTestId('activity-source').selectOption('git')
    await expect.poll(async () => win.getByTestId('swimlane').count()).toBe(1)
    const gitOnly = (await win.getByTestId('swimlanes').textContent()) ?? ''
    expect(gitOnly).toContain('Git · ')
    expect(gitOnly).not.toContain('Dagu · ')

    await win.getByTestId('activity-source').selectOption('all')
    await win.getByTestId('activity-view-graph').click()
    await expect(win.getByTestId('activity-graph')).toBeVisible()
    await expect.poll(async () => win.locator('[data-testid="graph-node"][data-source="git"][data-kind="external"]').count(), { timeout: 10_000 }).toBeGreaterThan(0)
    await expect.poll(async () => win.locator('[data-testid="graph-node"][data-source="dagu"]').count(), { timeout: 10_000 }).toBeGreaterThan(0)
    await expect.poll(async () => win.locator('[data-testid="graph-node"][data-source="postgres"]').count(), { timeout: 10_000 }).toBeGreaterThan(0)
    await win.locator('[data-testid="graph-node"][data-source="git"][data-kind="external"]').first().dispatchEvent('click')
    const detail = win.getByTestId('activity-detail')
    await expect(detail).toContainText('数据源')
    await expect(detail).toContainText('Git')
    await expect(detail).toContainText('引用')
  } finally {
    await app.close()
    await new Promise<void>((resolve) => daguServer.close(() => resolve()))
    rmSync(tmp, { recursive: true, force: true })
  }
})
