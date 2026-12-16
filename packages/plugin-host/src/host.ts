import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { encodeFrame, FrameDecoder, isResponse, type HighlightRule, type PluginManifest, type RpcRequest, type RpcResponse } from '@coterm/plugin-sdk'
import { compileRules, type CompiledRules } from './rules.js'

export interface PluginHealth {
  id: string
  status: 'starting' | 'ready' | 'restarting' | 'disabled'
  restarts: number
  lastError?: string
}

export interface PluginHostOptions {
  /** 单次调用上限，超时即计一次失败。 */
  maxCallMs?: number
  /** 连续失败多少次后熔断禁用。 */
  maxFailures?: number
  /** 子进程内最多允许重启几次（防无限重启风暴）。 */
  maxRestarts?: number
  cwd?: string
  env?: NodeJS.ProcessEnv
  spawnImpl?: typeof spawn
  clock?: () => number
}

interface RunningPlugin {
  manifest: PluginManifest
  child?: ChildProcessWithoutNullStreams
  decoder: FrameDecoder
  nextId: number
  pending: Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>
  rules?: CompiledRules
  /** 原始规则（下发给渲染层做低延迟本地匹配）。 */
  rawRules?: HighlightRule[]
  health: PluginHealth
  failures: number
}

/**
 * 插件宿主（spec §11）：每个插件一个独立子进程，JSON-RPC over stdio。
 *
 * 关键约束：
 * - 插件崩溃不能影响主进程（重启，超过上限则禁用）；
 * - 单次调用有超时，连续失败熔断；
 * - 高亮走本地规则快路径，`invoke` 只用于状态类逻辑。
 */
export class PluginHost {
  private readonly plugins = new Map<string, RunningPlugin>()
  private readonly o: Required<Pick<PluginHostOptions, 'maxCallMs' | 'maxFailures' | 'maxRestarts'>> & PluginHostOptions

  constructor(options: PluginHostOptions = {}) {
    this.o = { maxCallMs: options.maxCallMs ?? 5000, maxFailures: options.maxFailures ?? 3, maxRestarts: options.maxRestarts ?? 3, ...options }
  }

  async start(manifest: PluginManifest): Promise<PluginHealth> {
    const running: RunningPlugin = {
      manifest,
      decoder: new FrameDecoder(),
      nextId: 1,
      pending: new Map(),
      failures: 0,
      health: { id: manifest.id, status: 'starting', restarts: 0 },
    }
    this.plugins.set(manifest.id, running)
    await this.spawnPlugin(running)
    const result = await this.invoke<{ rules?: HighlightRule[] }>(manifest.id, 'initialize', {
      capabilities: manifest.capabilities,
    })
    running.rules = compileRules(result.rules ?? [])
    running.rawRules = result.rules ?? []
    running.health = { ...running.health, status: 'ready' }
    return running.health
  }

  /** 规则本地匹配（零往返）。 */
  highlight(pluginId: string, line: { text: string; kind: string }): ReturnType<CompiledRules['highlight']> {
    const plugin = this.plugins.get(pluginId)
    if (plugin?.rules === undefined) return []
    return plugin.rules.highlight(line as never)
  }

  health(pluginId: string): PluginHealth | undefined {
    return this.plugins.get(pluginId)?.health
  }

  /** 插件 initialize 返回的原始规则（供渲染层/其他消费者使用）。 */
  rulesRaw(pluginId: string): HighlightRule[] | undefined {
    return this.plugins.get(pluginId)?.rawRules
  }

  async invoke<T>(pluginId: string, method: string, params?: unknown, timeoutMs?: number): Promise<T> {
    const plugin = this.plugins.get(pluginId)
    if (plugin === undefined) throw new Error(`plugin not found: ${pluginId}`)
    if (plugin.child === undefined || plugin.health.status === 'disabled') throw new Error(`plugin unavailable: ${pluginId}`)
    const child = plugin.child
    const id = plugin.nextId++

    const request: RpcRequest = { jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) }
    const limit = timeoutMs ?? this.o.maxCallMs

    const result = await new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        plugin.pending.delete(id)
        this.recordFailure(plugin, `timeout after ${limit}ms: ${method}`)
        reject(new Error(`plugin timeout: ${method}`))
      }, limit)
      plugin.pending.set(id, { resolve, reject, timer })
      child.stdin.write(encodeFrame(request))
    })
    return result as T
  }

  async stop(pluginId: string): Promise<void> {
    const plugin = this.plugins.get(pluginId)
    if (plugin === undefined) return
    this.plugins.delete(pluginId)
    for (const [, pending] of plugin.pending) clearTimeout(pending.timer)
    plugin.pending.clear()
    plugin.child?.kill()
  }

  async stopAll(): Promise<void> {
    for (const id of [...this.plugins.keys()]) await this.stop(id)
  }

  private async spawnPlugin(plugin: RunningPlugin): Promise<void> {
    const spawnImpl = this.o.spawnImpl ?? spawn
    const child = spawnImpl(plugin.manifest.entry.command, plugin.manifest.entry.args, {
      cwd: this.o.cwd,
      env: { ...process.env, ...this.o.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    }) as ChildProcessWithoutNullStreams

    plugin.child = child
    plugin.decoder = new FrameDecoder()

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      for (const frame of plugin.decoder.push(chunk)) {
        if (!isResponse(frame)) continue
        const response = frame as RpcResponse
        const pending = plugin.pending.get(response.id ?? -1)
        if (pending === undefined) continue
        plugin.pending.delete(response.id ?? -1)
        clearTimeout(pending.timer)
        if (response.error !== undefined) pending.reject(new Error(response.error.message))
        else pending.resolve(response.result)
      }
    })

    child.on('exit', (code) => {
      plugin.child = undefined
      for (const [, pending] of plugin.pending) {
        clearTimeout(pending.timer)
        pending.reject(new Error(`plugin exited (code ${code})`))
      }
      plugin.pending.clear()
      if (this.plugins.has(plugin.manifest.id) && plugin.health.status !== 'disabled') {
        void this.restart(plugin)
      }
    })

    // 子进程启动失败（命令不存在等）也要能被上层感知
    child.on('error', (err) => {
      plugin.health = { ...plugin.health, lastError: err.message }
    })
  }

  private async restart(plugin: RunningPlugin): Promise<void> {
    if (plugin.health.restarts >= this.o.maxRestarts) {
      plugin.health = { ...plugin.health, status: 'disabled' }
      return
    }
    plugin.health = { ...plugin.health, status: 'restarting', restarts: plugin.health.restarts + 1 }
    await new Promise((r) => setTimeout(r, 50))
    try {
      await this.spawnPlugin(plugin)
      const result = await this.invoke<{ rules?: HighlightRule[] }>(plugin.manifest.id, 'initialize', {
        capabilities: plugin.manifest.capabilities,
      })
      plugin.rules = compileRules(result.rules ?? [])
      plugin.rawRules = result.rules ?? []
      plugin.health = { ...plugin.health, status: 'ready' }
    } catch (err) {
      plugin.health = { ...plugin.health, lastError: (err as Error).message }
    }
  }

  private recordFailure(plugin: RunningPlugin, message: string): void {
    plugin.failures += 1
    plugin.health = { ...plugin.health, lastError: message }
    if (plugin.failures >= this.o.maxFailures) {
      // 熔断：不让一个坏插件把终端拖死
      plugin.health = { ...plugin.health, status: 'disabled' }
      plugin.child?.kill()
    }
  }
}
