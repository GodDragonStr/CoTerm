import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { buildMcpServer } from './tools.js'
import type { AgentBridge } from './bridge.js'
import type { EventLog } from './events.js'
import type { TrajectoryService } from '../trajectory.js'
import type { ActivitySourcesService } from '../activity-sources.js'

export interface McpServerHandle {
  port: number
  token: string
  url: string
  close(): Promise<void>
}

export interface StartMcpServerOptions {
  bridge: AgentBridge
  events: EventLog
  /** 轨迹服务（可选）；提供后暴露轨迹查询工具。 */
  trajectory?: TrajectoryService
  /** 多源活动采集（可选）；Graph/DAG/DB 活动并入活动图谱工具。 */
  activitySources?: ActivitySourcesService
  /** 发现文件落盘目录；缺省 `$COTERM_DATA_DIR` 或 `~/.coterm`。 */
  dataDir?: string
  /** 固定 token（测试/稳定客户端配置用）；缺省随机生成。 */
  token?: string
  /** 固定端口（稳定客户端配置用）；缺省随机端口。 */
  port?: number
  host?: string
}

/** 读取并解析请求体（streamable HTTP 的 POST 需要预解析 body）。 */
async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim() === '') return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function isInitialize(body: unknown): boolean {
  return typeof body === 'object' && body !== null && (body as { method?: unknown }).method === 'initialize'
}

/**
 * 启动内嵌的 MCP HTTP server（spec §5）：
 * - 只绑 `127.0.0.1`，Bearer token 鉴权；
 * - 每个 initialize 建立一条 stateful transport，按 `mcp-session-id` 复用；
 * - 端点固定为 `/mcp`，发现信息写入 `<dataDir>/mcp.json`（0600）。
 */
export async function startMcpServer(o: StartMcpServerOptions): Promise<McpServerHandle> {
  const host = o.host ?? '127.0.0.1'
  const token = o.token ?? randomUUID()
  const transports = new Map<string, StreamableHTTPServerTransport>()

  async function newTransport(): Promise<StreamableHTTPServerTransport> {
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID(), enableJsonResponse: true })
    transport.onclose = (): void => {
      const id = transport.sessionId
      if (id !== undefined) transports.delete(id)
    }
    const server = buildMcpServer(o.bridge, o.events, o.trajectory, o.activitySources)
    await server.connect(transport)
    return transport
  }

  const authorized = (req: IncomingMessage): boolean => {
    const header = req.headers['authorization']
    return typeof header === 'string' && header === `Bearer ${token}`
  }

  const httpServer = createServer((req, res) => {
    void handle(req, res)
  })

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      if (!authorized(req)) {
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'unauthorized' }))
        return
      }
      const url = new URL(req.url ?? '/', `http://${host}`)
      if (url.pathname !== '/mcp') {
        res.writeHead(404).end()
        return
      }
      const header = req.headers['mcp-session-id']
      const sessionId = typeof header === 'string' ? header : undefined

      if (req.method === 'POST') {
        const body = await readJson(req)
        let transport = sessionId === undefined ? undefined : transports.get(sessionId)
        if (transport === undefined) {
          if (!isInitialize(body)) {
            res.writeHead(400, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ error: 'missing or invalid mcp-session-id' }))
            return
          }
          transport = await newTransport()
        }
        await transport.handleRequest(req, res, body)
        if (transport.sessionId !== undefined && !transports.has(transport.sessionId)) {
          transports.set(transport.sessionId, transport)
        }
        return
      }

      if (req.method === 'GET') {
        const transport = sessionId === undefined ? undefined : transports.get(sessionId)
        if (transport === undefined) {
          res.writeHead(400).end()
          return
        }
        await transport.handleRequest(req, res)
        return
      }

      if (req.method === 'DELETE') {
        const transport = sessionId === undefined ? undefined : transports.get(sessionId)
        if (transport === undefined) {
          res.writeHead(404).end()
          return
        }
        await transport.handleRequest(req, res)
        if (sessionId !== undefined) transports.delete(sessionId)
        return
      }

      res.writeHead(405).end()
    } catch (err) {
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
    }
  }

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject)
    httpServer.listen(o.port ?? 0, host, () => resolve())
  })

  const address = httpServer.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  const url = `http://${host}:${port}/mcp`

  const dataDir = o.dataDir ?? process.env['COTERM_DATA_DIR'] ?? join(homedir(), '.coterm')
  try {
    await mkdir(dataDir, { recursive: true })
    const discovery = { url, token, pid: process.pid, startedAt: new Date().toISOString() }
    await writeFile(join(dataDir, 'mcp.json'), JSON.stringify(discovery, null, 2), { mode: 0o600 })
  } catch {
    // 发现文件写不了不影响接入（Agent 仍可手工配置 url/token）
  }

  return {
    port,
    token,
    url,
    async close(): Promise<void> {
      for (const transport of transports.values()) {
        try {
          await transport.close()
        } catch {
          // 单条连接关闭失败不影响整体退出
        }
      }
      transports.clear()
      await new Promise<void>((resolve) => httpServer.close(() => resolve()))
    },
  }
}
