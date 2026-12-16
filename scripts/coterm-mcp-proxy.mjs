// opencode 本地 MCP 桥：stdio(JSON-RPC) ↔ CoTerm Streamable HTTP MCP。
// 设计说明、配置方法与技术难点见 docs/OPENCODE_MCP.md；修改本文件请同步更新该文档。
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { URL } from 'node:url'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

function discoveryCandidates() {
  const explicit = process.argv[2] ?? process.env['COTERM_MCP_DISCOVERY']
  const dataDir = process.env['COTERM_DATA_DIR']
  const list = [
    explicit,
    dataDir === undefined || dataDir === '' ? undefined : join(dataDir, 'mcp.json'),
    join(homedir(), '.coterm', 'mcp.json'),
    resolve(process.cwd(), '.cache/home/.coterm/mcp.json'),
    resolve(process.cwd(), 'CoTerm/.cache/home/.coterm/mcp.json'),
    resolve(process.cwd(), '../CoTerm/.cache/home/.coterm/mcp.json'),
  ]
  return [...new Set(list.filter((p) => typeof p === 'string' && p !== ''))]
}

function pidAlive(pid) {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return true
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err instanceof Error && err.code === 'EPERM'
  }
}

function readDiscoveries() {
  const out = []
  const dead = []
  for (const path of discoveryCandidates()) {
    let stat
    let raw
    try {
      stat = statSync(path)
      raw = readFileSync(path, 'utf8')
    } catch {
      continue
    }
    try {
      const parsed = JSON.parse(raw)
      if (typeof parsed?.url !== 'string' || typeof parsed?.token !== 'string') continue
      if (!pidAlive(parsed.pid)) {
        dead.push(`${path}（pid=${String(parsed.pid)} 已退出）`)
        continue
      }
      out.push({ path, url: parsed.url, token: parsed.token, mtimeMs: stat.mtimeMs })
    } catch {
      // ignore malformed candidate, try next
    }
  }
  return { live: out.sort((a, b) => b.mtimeMs - a.mtimeMs), dead }
}

const toolsCacheFile = join(process.env['XDG_CACHE_HOME'] ?? join(homedir(), '.cache'), 'coterm', 'opencode-mcp-tools.json')

function writeToolsCache(result) {
  try {
    mkdirSync(dirname(toolsCacheFile), { recursive: true })
    writeFileSync(toolsCacheFile, JSON.stringify({ savedAt: Date.now(), tools: Array.isArray(result?.tools) ? result.tools : [] }), 'utf8')
  } catch {
    // 缓存失败不影响正常调用
  }
}

function readToolsCache() {
  try {
    const parsed = JSON.parse(readFileSync(toolsCacheFile, 'utf8'))
    if (Array.isArray(parsed?.tools) && parsed.tools.length > 0) return { tools: parsed.tools }
  } catch {
    // 无缓存
  }
  return undefined
}

let upstream
let upstreamKey = ''
let connecting

async function connectUpstream() {
  const { live: candidates, dead } = readDiscoveries()
  if (candidates.length === 0) {
    if (dead.length > 0) throw new Error(`CoTerm mcp.json 已过期（${dead.join('; ')}），请重新启动 CoTerm`)
    throw new Error('未找到 CoTerm mcp.json，请先启动 CoTerm（quickstart 或 npm start）')
  }
  let lastError
  for (const disc of candidates) {
    const key = `${disc.url}\u0000${disc.token}\u0000${disc.mtimeMs}`
    if (upstream !== undefined && upstreamKey === key) return upstream
    if (upstream !== undefined) {
      try {
        await upstream.close()
      } catch {
        // ignore
      }
      upstream = undefined
      upstreamKey = ''
    }
    const client = new Client({ name: 'opencode-coterm-proxy', version: '0.1.0' })
    const transport = new StreamableHTTPClientTransport(new URL(disc.url), {
      requestInit: { headers: { Authorization: `Bearer ${disc.token}` } },
    })
    try {
      await client.connect(transport)
      upstream = client
      upstreamKey = key
      return client
    } catch (err) {
      lastError = err
      try {
        await client.close()
      } catch {
        // ignore
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('无法连接 CoTerm MCP')
}

async function ensureUpstream() {
  if (connecting !== undefined) {
    try {
      await connecting
    } catch {
      // 下面的新尝试会给出最新错误
    }
  }
  const task = connectUpstream()
  connecting = task
  try {
    return await task
  } finally {
    if (connecting === task) connecting = undefined
  }
}

async function resetUpstream() {
  const old = upstream
  upstream = undefined
  upstreamKey = ''
  if (old !== undefined) {
    try {
      await old.close()
    } catch {
      // ignore
    }
  }
}

const server = new Server(
  { name: 'opencode-coterm-proxy', version: '0.1.0' },
  { capabilities: { tools: {} } },
)

server.setRequestHandler(ListToolsRequestSchema, async () => {
  let lastError
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const client = await ensureUpstream()
      const result = await client.listTools()
      writeToolsCache(result)
      return result
    } catch (err) {
      lastError = err
      await resetUpstream()
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 250))
    }
  }
  const cached = readToolsCache()
  if (cached !== undefined) return cached
  const detail = lastError instanceof Error ? lastError.message : String(lastError)
  throw new Error(`CoTerm MCP 不可用：${detail}。请先启动 CoTerm（sh scripts/quickstart.sh）再重启 opencode。`)
})

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  try {
    const client = await ensureUpstream()
    return await client.callTool({
      name: request.params.name,
      arguments: request.params.arguments ?? {},
    })
  } catch (err) {
    // 调用失败只丢弃上游连接，不在代理层自动重试，避免重复执行有副作用的命令；下次请求会重连。
    await resetUpstream()
    const detail = err instanceof Error ? err.message : String(err)
    throw new Error(`CoTerm MCP 调用失败（请确认 CoTerm 正在运行）：${detail}`)
  }
})

const transport = new StdioServerTransport()
await server.connect(transport)

process.on('SIGTERM', () => {
  void server.close().finally(() => process.exit(0))
})
process.on('SIGINT', () => {
  void server.close().finally(() => process.exit(0))
})
