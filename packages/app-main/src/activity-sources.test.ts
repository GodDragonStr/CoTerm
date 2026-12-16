import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ActivitySourcesService, collectDagu, collectGit, collectPostgres } from './activity-sources.js'

const dirs: string[] = []
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('Git 活动采集', () => {
  it('读取真实仓库提交：哈希/作者/文件指标/仓库泳道', async () => {
    const repo = tempDir('coterm-git-')
    execFileSync('git', ['-C', repo, 'init', '-q'])
    execFileSync('git', ['-C', repo, 'config', 'user.email', 'dev@example.com'])
    execFileSync('git', ['-C', repo, 'config', 'user.name', 'CoTerm Dev'])
    writeFileSync(join(repo, 'a.txt'), 'hello\n')
    execFileSync('git', ['-C', repo, 'add', '.'])
    execFileSync('git', ['-C', repo, 'commit', '-q', '-m', 'feat: initial commit'])
    const res = await collectGit({ repos: [repo], limit: 5 }, {}, { cwd: repo, env: {} })
    expect(res.status.ok).toBe(true)
    expect(res.status.label).toBe('Git')
    const item = res.items[0]
    expect(item?.source).toBe('git')
    expect(item?.operation).toBe('commit')
    expect(item?.label).toContain('feat: initial commit')
    expect(item?.actor).toEqual({ kind: 'human', name: 'CoTerm Dev' })
    expect(item?.metrics).toMatchObject({ files: 1 })
    expect(item?.laneId.startsWith('git:')).toBe(true)
    expect(item?.laneLabel).toContain('Git · ')
  })

  it('非 Git 目录返回明确状态而不抛错', async () => {
    const dir = tempDir('coterm-nogit-')
    const res = await collectGit({ repos: [dir] }, {}, { cwd: dir, env: {} })
    expect(res.items).toEqual([])
    expect(res.status.ok).toBe(false)
    expect(res.status.message).toBeTruthy()
  })
})

describe('Dagu 活动采集', () => {
  it('解析 /api/v1/dag-runs 的运行记录并关联 DAG 泳道', async () => {
    const res = await collectDagu(
      { baseUrl: 'http://dagu.local' },
      {},
      {
        getJson: async () => ({
          dagRuns: [
            {
              name: 'deploy',
              dagRunId: 'run-1',
              startedAt: '2026-12-15T06:09:00.000+08:00',
              finishedAt: '2026-12-15T06:09:25.929+08:00',
              statusLabel: 'succeeded',
              triggerType: 'scheduler',
              workerId: 'local',
            },
          ],
        }),
      },
    )
    expect(res.status).toMatchObject({ source: 'dagu', ok: true, count: 1 })
    const item = res.items[0]
    expect(item).toMatchObject({
      source: 'dagu',
      laneId: 'dagu:deploy',
      laneLabel: 'Dagu · deploy',
      operation: 'run',
      ref: 'run-1',
      status: 'succeeded',
      durationMs: 25929,
    })
    expect(item?.label).toBe('deploy · succeeded')
  })

  it('Dagu 服务不可达时返回不可用状态', async () => {
    const res = await collectDagu(
      { baseUrl: 'http://127.0.0.1:1' },
      {},
      { getJson: async () => Promise.reject(new Error('ECONNREFUSED')) },
    )
    expect(res.items).toEqual([])
    expect(res.status.ok).toBe(false)
    expect(res.status.message).toContain('Dagu 不可达')
  })
})

describe('PostgreSQL 活动采集', () => {
  it('未配置连接串时给出配置提示', async () => {
    const res = await collectPostgres({}, {}, { env: {} })
    expect(res.status.ok).toBe(false)
    expect(res.status.message).toContain('COTERM_PG_DSN')
  })

  it('通过 psql 执行 JSON 查询并映射数据库/操作/耗时', async () => {
    const calls: Array<{ cmd: string; args: string[] }> = []
    const res = await collectPostgres(
      { dsn: 'postgresql://user:secret@db.local:5432/coterm', limit: 10 },
      {},
      {
        env: {},
        run: async (cmd, args) => {
          calls.push({ cmd, args })
          return {
            stdout: JSON.stringify([
              {
                t: 1_700_000_000_000,
                operation: 'SELECT',
                label: 'select * from jobs',
                actor: 'psql',
                ref: '42',
                database: 'coterm',
                status: 'active',
                duration_ms: 12,
              },
            ]),
            stderr: '',
          }
        },
      },
    )
    expect(calls[0]?.cmd).toBe('psql')
    expect(calls[0]?.args).toEqual(expect.arrayContaining(['-d', 'postgresql://user:secret@db.local:5432/coterm']))
    expect(calls[0]?.args.at(-1)).toContain('json_agg')
    expect(res.status).toMatchObject({ source: 'postgres', ok: true, count: 1 })
    expect(res.items[0]).toMatchObject({
      source: 'postgres',
      laneId: 'postgres:coterm',
      laneLabel: 'PostgreSQL · coterm',
      operation: 'SELECT',
      label: 'select * from jobs',
      ref: '42',
      status: 'active',
      durationMs: 12,
      actor: { kind: 'human', name: 'psql' },
    })
  })
})

describe('ActivitySourcesService', () => {
  it('配置文件可分别关闭数据源，COTERM_ACTIVITY_SOURCES=off 直接返回空', async () => {
    const dataDir = tempDir('coterm-src-')
    writeFileSync(
      join(dataDir, 'activity-sources.json'),
      JSON.stringify({ git: { enabled: false }, dagu: { enabled: false }, postgres: { enabled: false } }),
      'utf8',
    )
    const svc = new ActivitySourcesService({ dataDir, deps: { env: {}, cwd: dataDir } })
    expect(await svc.collect({})).toEqual({ items: [], sources: [] })
    const off = new ActivitySourcesService({ dataDir, deps: { env: { COTERM_ACTIVITY_SOURCES: 'off' }, cwd: dataDir } })
    expect(await off.collect({})).toEqual({ items: [], sources: [] })
  })
})
