import type { HighlightStyle } from '@coterm/core/transcript/types'

/** 插件能力：宿主只投递插件声明过的能力对应的方法（spec §11.2）。 */
export type Capability = 'terminal.highlight' | 'terminal.transform' | 'session.onConnect'

export interface PluginManifest {
  id: string
  name: string
  version: string
  entry: { command: string; args: string[] }
  capabilities: Capability[]
  activation?: 'onStart' | 'onSession'
  limits?: { maxMemoryMb?: number; maxCallMs?: number }
}

export interface HighlightRule {
  /** 正则源码（宿主本地编译，快速路径零往返）。 */
  pattern: string
  /** 正则标志（i/m 等）；Tabby 的 isCaseSensitive=false 会转成 i。 */
  flags?: string
  style: HighlightStyle
  /** 可选：只对命中这些行类型生效。 */
  kinds?: string[]
}

export interface RpcRequest {
  jsonrpc: '2.0'
  id: number
  method: string
  params?: unknown
}

export interface RpcResponse {
  jsonrpc: '2.0'
  id: number | null
  result?: unknown
  error?: { code: number; message: string }
}

/**
 * NDJSON 帧编解码：一行一个 JSON。
 *
 * 为什么是 NDJSON 而不是 Content-Length：跨语言最容易实现（Python/Go 一行 `readline` 就能写插件），
 * 而且天然免疫"帧头算错导致整条流错位"这类难查问题。
 */
export function encodeFrame(message: RpcRequest | RpcResponse): string {
  return `${JSON.stringify(message)}\n`
}

export class FrameDecoder {
  private buffer = ''

  /** 喂入任意切片，返回其中完整的帧（跨 chunk 的安全点）。 */
  push(chunk: string): Array<RpcRequest | RpcResponse> {
    this.buffer += chunk
    const out: Array<RpcRequest | RpcResponse> = []
    let index = this.buffer.indexOf('\n')
    while (index >= 0) {
      const line = this.buffer.slice(0, index).trim()
      this.buffer = this.buffer.slice(index + 1)
      if (line !== '') {
        try {
          out.push(JSON.parse(line) as RpcRequest | RpcResponse)
        } catch {
          // 坏帧丢弃：不能让一行坏数据毒死整条通道
        }
      }
      index = this.buffer.indexOf('\n')
    }
    return out
  }

  get pending(): string {
    return this.buffer
  }
}

export function isResponse(message: RpcRequest | RpcResponse): message is RpcResponse {
  return 'id' in message && !('method' in message)
}

export function isManifest(value: unknown): value is PluginManifest {
  if (typeof value !== 'object' || value === null) return false
  const m = value as Record<string, unknown>
  const entry = m['entry'] as Record<string, unknown> | undefined
  return (
    typeof m['id'] === 'string' &&
    typeof m['name'] === 'string' &&
    typeof m['version'] === 'string' &&
    Array.isArray(m['capabilities']) &&
    typeof entry === 'object' &&
    entry !== null &&
    typeof entry['command'] === 'string' &&
    Array.isArray(entry['args'])
  )
}
