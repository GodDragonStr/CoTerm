import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import { homedir } from 'node:os'
import { basename, delimiter, join, resolve } from 'node:path'
import type { ActivitySourceStatus, ExternalActivity } from './activity.js'

export interface ActivityQuery {
  since?: number
  until?: number
  limit?: number
}

export interface GitSourceConfig {
  enabled?: boolean
  /** 要采集的仓库目录；缺省当前工作目录 / COTERM_GIT_REPOS。 */
  repos?: string[]
  limit?: number
}

export interface DaguSourceConfig {
  enabled?: boolean
  /** Dagu Web API 地址；缺省 COTERM_DAGU_URL 或 ~/.config/dagu/config.yaml。 */
  baseUrl?: string
  limit?: number
}

export interface PostgresSourceConfig {
  enabled?: boolean
  name?: string
  /** 连接串；缺省 COTERM_PG_DSN。 */
  dsn?: string
  psqlPath?: string
  /** 自定义查询：需返回含 t/operation/label 等字段的行集合。 */
  query?: string
  limit?: number
}

export interface ActivitySourcesConfig {
  git?: GitSourceConfig
  dagu?: DaguSourceConfig
  postgres?: PostgresSourceConfig
}

export interface CollectedActivity {
  items: ExternalActivity[]
  sources: ActivitySourceStatus[]
}

interface SourceResult {
  items: ExternalActivity[]
  status: ActivitySourceStatus
}

export interface CommandRunner {
  (cmd: string, args: string[], opts?: { timeoutMs?: number }): Promise<{ stdout: string; stderr: string }>
}

export interface CollectorDeps {
  run?: CommandRunner
  getJson?: (url: string, timeoutMs: number) => Promise<unknown>
  home?: string
  cwd?: string
  env?: Record<string, string | undefined>
  now?: () => number
}

const defaultRun: CommandRunner = (cmd, args, opts) =>
  new Promise((resolvePromise, rejectPromise) => {
    execFile(
      cmd,
      args,
      { encoding: 'utf8', timeout: opts?.timeoutMs ?? 5000, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err !== null) {
          const first = stderr.trim().split('\n')[0] ?? ''
          rejectPromise(new Error(first === '' ? err.message : `${err.message}: ${first.slice(0, 160)}`))
          return
        }
        resolvePromise({ stdout, stderr })
      },
    )
  })

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function asText(v: unknown): string | undefined {
  if (typeof v === 'string') return v.trim() === '' ? undefined : v
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  return undefined
}

function asNumber(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v)
    if (Number.isFinite(n)) return n
  }
  return undefined
}

function parseTime(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v < 1e11 ? v * 1000 : v
  if (typeof v === 'string' && v.trim() !== '') {
    const ms = Date.parse(v)
    return Number.isNaN(ms) ? undefined : ms
  }
  return undefined
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message.replace(/\s+/g, ' ').trim() : String(err)
}

function inRange(t: number, q: ActivityQuery): boolean {
  if (q.since !== undefined && t < q.since) return false
  if (q.until !== undefined && t > q.until) return false
  return true
}

function httpGetJson(url: string, timeoutMs: number): Promise<unknown> {
  return new Promise((resolvePromise, rejectPromise) => {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch (err) {
      rejectPromise(new Error(`非法 URL：${errText(err)}`))
      return
    }
    const mod = parsed.protocol === 'https:' ? https : http
    const req = mod.get(parsed, { headers: { accept: 'application/json' } }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => {
        body += typeof chunk === 'string' ? chunk : String(chunk)
      })
      res.on('end', () => {
        if ((res.statusCode ?? 0) >= 400) {
          rejectPromise(new Error(`HTTP ${res.statusCode ?? 0}`))
          return
        }
        try {
          resolvePromise(JSON.parse(body) as unknown)
        } catch {
          rejectPromise(new Error('响应不是合法 JSON'))
        }
      })
    })
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')))
    req.on('error', (err) => rejectPromise(err))
  })
}

export const DEFAULT_PG_QUERY = `SELECT
  COALESCE(EXTRACT(EPOCH FROM query_start) * 1000, 0) AS t,
  COALESCE(state, 'activity') AS operation,
  left(COALESCE(query, ''), 400) AS label,
  COALESCE(application_name, '') AS actor,
  pid::text AS ref,
  COALESCE(usename, '') AS username,
  COALESCE(datname, '') AS database,
  COALESCE(state, '') AS status
FROM pg_stat_activity
WHERE pid <> pg_backend_pid()
ORDER BY query_start DESC NULLS LAST
LIMIT 100`

export async function loadActivitySourcesConfig(dataDir: string, configPath?: string): Promise<ActivitySourcesConfig> {
  const path = configPath ?? join(dataDir, 'activity-sources.json')
  try {
    const raw = await readFile(path, 'utf8')
    const parsed = JSON.parse(raw) as unknown
    if (!isRecord(parsed)) return {}
    return {
      ...(isRecord(parsed['git']) ? { git: parsed['git'] as GitSourceConfig } : {}),
      ...(isRecord(parsed['dagu']) ? { dagu: parsed['dagu'] as DaguSourceConfig } : {}),
      ...(isRecord(parsed['postgres']) ? { postgres: parsed['postgres'] as PostgresSourceConfig } : {}),
    }
  } catch {
    return {}
  }
}

async function daguUrlFromConfig(home: string): Promise<string> {
  try {
    const raw = await readFile(join(home, '.config', 'dagu', 'config.yaml'), 'utf8')
    const hostRaw = /^host:\s*["']?([^"'\s#]+)/m.exec(raw)?.[1] ?? '127.0.0.1'
    const portRaw = /^port:\s*["']?(\d+)/m.exec(raw)?.[1] ?? '8000'
    const host = hostRaw === '0.0.0.0' || hostRaw === '::' ? '127.0.0.1' : hostRaw
    const port = Number(portRaw)
    return `http://${host}:${Number.isFinite(port) ? port : 8000}`
  } catch {
    return 'http://127.0.0.1:8000'
  }
}

export async function collectGit(cfg: GitSourceConfig, q: ActivityQuery, deps: CollectorDeps = {}): Promise<SourceResult> {
  const run = deps.run ?? defaultRun
  const cwd = deps.cwd ?? process.cwd()
  const env = deps.env ?? process.env
  const envRepos = (env['COTERM_GIT_REPOS'] ?? '')
    .split(delimiter)
    .map((s) => s.trim())
    .filter((s) => s !== '')
  const repoInputs = cfg.repos ?? (envRepos.length > 0 ? envRepos : [cwd])
  const limit = Math.max(1, Math.min(cfg.limit ?? 50, q.limit ?? cfg.limit ?? 50))
  const items: ExternalActivity[] = []
  const errors: string[] = []
  for (const repoInput of repoInputs) {
    const repo = resolve(cwd, repoInput)
    const args = [
      '-C',
      repo,
      'log',
      '-n',
      String(limit),
      '--numstat',
      '--pretty=format:%x1e%H%x1f%an%x1f%aI%x1f%cI%x1f%s',
    ]
    if (q.since !== undefined) args.push(`--since=${new Date(q.since).toISOString()}`)
    if (q.until !== undefined) args.push(`--until=${new Date(q.until).toISOString()}`)
    try {
      const { stdout } = await run('git', args, { timeoutMs: 8000 })
      const repoLabel = basename(repo)
      for (const block of stdout.split('\x1e')) {
        const trimmed = block.trim()
        if (trimmed === '') continue
        const lines = trimmed.split('\n')
        const header = (lines[0] ?? '').split('\x1f')
        if (header.length < 5) continue
        const hash = header[0] ?? ''
        const author = header[1] ?? ''
        const authorDate = header[2] ?? ''
        const commitDate = header[3] ?? ''
        const subject = header[4] ?? ''
        if (hash === '') continue
        const t = parseTime(commitDate !== '' ? commitDate : authorDate)
        if (t === undefined || !inRange(t, q)) continue
        let files = 0
        let insertions = 0
        let deletions = 0
        for (const line of lines.slice(1)) {
          const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line.trim())
          if (m === null) continue
          files += 1
          if (m[1] !== '-' && m[1] !== undefined) insertions += Number(m[1])
          if (m[2] !== '-' && m[2] !== undefined) deletions += Number(m[2])
        }
        items.push({
          id: `git:${hash}`,
          source: 'git',
          laneId: `git:${repo}`,
          laneLabel: `Git · ${repoLabel}`,
          t,
          ...(author === '' ? {} : { actor: { kind: 'human', name: author } }),
          context: `Git · ${repoLabel}`,
          operation: 'commit',
          label: `${hash.slice(0, 7)} ${subject}`.trim(),
          ref: hash,
          detail: files > 0 ? `${files} 文件 · +${insertions} -${deletions}` : subject,
          metrics: { files, insertions, deletions },
        })
      }
    } catch (err) {
      errors.push(`${basename(repo)}: ${errText(err)}`)
    }
  }
  items.sort((a, b) => a.t - b.t)
  const status: ActivitySourceStatus = {
    source: 'git',
    label: 'Git',
    ok: items.length > 0 || errors.length === 0,
    count: items.length,
    ...(errors.length === 0 ? {} : { message: errors.join('; ').slice(0, 240) }),
  }
  return { items, status }
}

export async function collectDagu(cfg: DaguSourceConfig, q: ActivityQuery, deps: CollectorDeps = {}): Promise<SourceResult> {
  const getJson = deps.getJson ?? httpGetJson
  const env = deps.env ?? process.env
  const home = deps.home ?? homedir()
  const base = (cfg.baseUrl ?? env['COTERM_DAGU_URL'] ?? (await daguUrlFromConfig(home))).replace(/\/+$/, '')
  try {
    const data = await getJson(`${base}/api/v1/dag-runs`, 3000)
    const list = isRecord(data) && Array.isArray(data['dagRuns']) ? data['dagRuns'] : []
    const items: ExternalActivity[] = []
    for (const raw of list) {
      if (!isRecord(raw)) continue
      const name = asText(raw['name']) ?? 'dag'
      const runId = asText(raw['dagRunId']) ?? asText(raw['id']) ?? `${name}:${asText(raw['startedAt']) ?? ''}`
      const started = parseTime(raw['startedAt'] ?? raw['scheduleTime'])
      if (started === undefined || !inRange(started, q)) continue
      const finished = parseTime(raw['finishedAt'])
      const durationMs = finished !== undefined && finished >= started ? finished - started : undefined
      const statusLabel = asText(raw['statusLabel']) ?? asText(raw['status'])
      const trigger = asText(raw['triggerType'])
      const worker = asText(raw['workerId'])
      const detailParts = [trigger === undefined ? undefined : `trigger=${trigger}`, worker === undefined ? undefined : `worker=${worker}`].filter(
        (x): x is string => x !== undefined,
      )
      items.push({
        id: `dagu:${name}:${runId}`,
        source: 'dagu',
        laneId: `dagu:${name}`,
        laneLabel: `Dagu · ${name}`,
        t: started,
        ...(finished === undefined ? {} : { endT: finished }),
        context: `Dagu · ${name}`,
        operation: 'run',
        label: `${name} · ${statusLabel ?? 'run'}`,
        ref: runId,
        ...(statusLabel === undefined ? {} : { status: statusLabel }),
        ...(durationMs === undefined ? {} : { durationMs }),
        ...(detailParts.length === 0 ? {} : { detail: detailParts.join(' · ') }),
      })
    }
    items.sort((a, b) => b.t - a.t)
    items.splice(Math.max(1, cfg.limit ?? 50))
    items.sort((a, b) => a.t - b.t)
    return {
      items,
      status: { source: 'dagu', label: 'Dagu', ok: true, count: items.length },
    }
  } catch (err) {
    return {
      items: [],
      status: { source: 'dagu', label: 'Dagu', ok: false, count: 0, message: `Dagu 不可达（${base}）：${errText(err)}` },
    }
  }
}

function pgDatabaseName(dsn: string): string {
  try {
    const u = new URL(dsn)
    const db = u.pathname.replace(/^\/+/, '')
    if (db !== '') return db
    const qp = u.searchParams.get('dbname')
    if (qp !== null && qp !== '') return qp
  } catch {
    // 非 URL 形式连接串退回默认名
  }
  return 'default'
}

export async function collectPostgres(
  cfg: PostgresSourceConfig,
  q: ActivityQuery,
  deps: CollectorDeps = {},
): Promise<SourceResult> {
  const env = deps.env ?? process.env
  const run = deps.run ?? defaultRun
  const dsn = cfg.dsn ?? env['COTERM_PG_DSN'] ?? ''
  if (dsn === '') {
    return {
      items: [],
      status: {
        source: 'postgres',
        label: 'PostgreSQL',
        ok: false,
        count: 0,
        message: '未配置：设置 COTERM_PG_DSN 或 activity-sources.json 的 postgres.dsn',
      },
    }
  }
  const name = cfg.name !== undefined && cfg.name !== '' ? cfg.name : pgDatabaseName(dsn)
  const psql = cfg.psqlPath ?? 'psql'
  const query = (cfg.query ?? DEFAULT_PG_QUERY).trim().replace(/;+\s*$/, '')
  const sql = `SELECT COALESCE(json_agg(row_to_json(q)), '[]'::json)::text FROM (${query}) q`
  try {
    const { stdout } = await run(psql, ['-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-d', dsn, '-c', sql], { timeoutMs: 8000 })
    const text = stdout.trim()
    const parsed = text === '' ? [] : (JSON.parse(text) as unknown)
    const rows = Array.isArray(parsed) ? parsed : []
    const items: ExternalActivity[] = []
    for (const raw of rows) {
      if (!isRecord(raw)) continue
      const t = parseTime(raw['t'] ?? raw['query_start'] ?? raw['started_at'])
      if (t === undefined || !inRange(t, q)) continue
      const operation = asText(raw['operation'] ?? raw['kind'] ?? raw['state'] ?? raw['op']) ?? 'activity'
      const rawLabel = asText(raw['label'] ?? raw['query'] ?? raw['text'] ?? raw['action']) ?? ''
      const label = (rawLabel.replace(/\s+/g, ' ').trim() || operation).slice(0, 140)
      const db = asText(raw['database'] ?? raw['datname'] ?? raw['db']) ?? name
      const ref = asText(raw['ref'] ?? raw['pid'] ?? raw['id'])
      const status = asText(raw['status'] ?? raw['state'] ?? raw['kind'])
      const actorName = asText(raw['actor'] ?? raw['application_name'] ?? raw['username'] ?? raw['usename'])
      const durationMs = asNumber(raw['duration_ms'] ?? raw['durationMs'])
      const endT = parseTime(raw['endT'] ?? raw['end_t'] ?? raw['finished_at'])
      items.push({
        id: `postgres:${db}:${ref ?? label}:${t}`,
        source: 'postgres',
        laneId: `postgres:${db}`,
        laneLabel: `PostgreSQL · ${db}`,
        t,
        ...(endT !== undefined ? { endT } : durationMs !== undefined ? { endT: t + durationMs } : {}),
        ...(actorName === undefined ? {} : { actor: { kind: 'human', name: actorName } }),
        context: `PostgreSQL · ${db}`,
        operation,
        label,
        ...(ref === undefined ? {} : { ref }),
        ...(status === undefined ? {} : { status }),
        ...(durationMs === undefined ? {} : { durationMs }),
        ...(rawLabel === '' ? {} : { detail: rawLabel.slice(0, 400) }),
      })
    }
    items.sort((a, b) => b.t - a.t)
    items.splice(Math.max(1, cfg.limit ?? 50))
    items.sort((a, b) => a.t - b.t)
    return {
      items,
      status: { source: 'postgres', label: 'PostgreSQL', ok: true, count: items.length },
    }
  } catch (err) {
    return {
      items: [],
      status: { source: 'postgres', label: 'PostgreSQL', ok: false, count: 0, message: `PostgreSQL 采集失败：${errText(err)}` },
    }
  }
}

export interface ActivitySourcesServiceOptions {
  dataDir: string
  configPath?: string
  deps?: CollectorDeps
  ttlMs?: number
}

/** 多源活动采集器：Git / Dagu / PostgreSQL 并行采集，短 TTL 缓存避免泳道与图谱重复拉取。 */
export class ActivitySourcesService {
  private cache: { key: string; at: number; value: Promise<CollectedActivity> } | undefined

  constructor(private readonly o: ActivitySourcesServiceOptions) {}

  collect(q: ActivityQuery = {}): Promise<CollectedActivity> {
    const env = this.o.deps?.env ?? process.env
    if (env['COTERM_ACTIVITY_SOURCES'] === 'off') return Promise.resolve({ items: [], sources: [] })
    const key = `${q.since ?? ''}:${q.until ?? ''}:${q.limit ?? ''}`
    const now = this.o.deps?.now?.() ?? Date.now()
    if (this.cache !== undefined && this.cache.key === key && now - this.cache.at < (this.o.ttlMs ?? 1500)) {
      return this.cache.value
    }
    const value = this.collectNow(q)
    this.cache = { key, at: now, value }
    return value
  }

  private async collectNow(q: ActivityQuery): Promise<CollectedActivity> {
    const cfg = await loadActivitySourcesConfig(this.o.dataDir, this.o.configPath)
    const deps = this.o.deps ?? {}
    const tasks: Array<Promise<SourceResult>> = []
    if (cfg.git?.enabled !== false) tasks.push(collectGit(cfg.git ?? {}, q, deps))
    if (cfg.dagu?.enabled !== false) tasks.push(collectDagu(cfg.dagu ?? {}, q, deps))
    if (cfg.postgres?.enabled !== false) tasks.push(collectPostgres(cfg.postgres ?? {}, q, deps))
    const results = await Promise.all(tasks)
    return {
      items: results.flatMap((r) => r.items).sort((a, b) => a.t - b.t),
      sources: results.map((r) => r.status),
    }
  }
}
