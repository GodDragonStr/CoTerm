import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PluginManifest } from '@coterm/plugin-sdk'
import type { PluginHealth, PluginHost } from '@coterm/plugin-host'

export interface PluginInfo {
  id: string
  name: string
  version: string
  description?: string
  capabilities: string[]
  builtin: boolean
  enabled: boolean
  status: PluginHealth['status'] | 'stopped'
  restarts: number
  lastError?: string
  dir: string
  rules?: Array<{ pattern: string; remark?: string }>
}

export interface PluginManagerOptions {
  host: PluginHost
  /** 内置插件目录（随应用分发）。 */
  builtinDir: string
  /** 用户安装插件目录（可写）。 */
  userDir: string
  /** 启用状态持久化文件。 */
  stateFile: string
  /** 允许测试替换子进程入口。 */
  execPath?: string
}

interface ManifestFile extends PluginManifest {
  description?: string
}

interface State {
  disabled: string[]
}

/** 插件安装/启停/卸载管理：内置插件只读，用户插件安装在 dataDir/plugins。 */
export class PluginManager {
  private readonly o: PluginManagerOptions
  private disabled = new Set<string>()

  constructor(o: PluginManagerOptions) {
    this.o = o
    try {
      const raw = JSON.parse(readFileSync(o.stateFile, 'utf8')) as State
      if (Array.isArray(raw.disabled)) this.disabled = new Set(raw.disabled.filter((x) => typeof x === 'string'))
    } catch {
      // 没有状态文件：全部默认启用
    }
  }

  private persist(): void {
    try {
      mkdirSync(join(this.o.stateFile, '..'), { recursive: true })
      writeFileSync(this.o.stateFile, JSON.stringify({ disabled: [...this.disabled] }, null, 2), 'utf8')
    } catch {
      // 状态落盘失败不影响运行
    }
  }

  private manifestAt(dir: string): ManifestFile | undefined {
    try {
      const m = JSON.parse(readFileSync(join(dir, 'plugin.json'), 'utf8')) as ManifestFile
      if (typeof m.id !== 'string' || typeof m.name !== 'string' || typeof m.version !== 'string') return undefined
      if (m.entry === undefined || typeof m.entry.command !== 'string' || !Array.isArray(m.entry.args)) return undefined
      return m
    } catch {
      return undefined
    }
  }

  private scan(): Array<{ dir: string; manifest: ManifestFile; builtin: boolean }> {
    const out: Array<{ dir: string; manifest: ManifestFile; builtin: boolean }> = []
    const seen = new Set<string>()
    for (const [base, builtin] of [
      [this.o.builtinDir, true],
      [this.o.userDir, false],
    ] as const) {
      if (!existsSync(base)) continue
      for (const name of readdirSync(base)) {
        const dir = join(base, name)
        const manifest = this.manifestAt(dir)
        if (manifest === undefined) continue
        if (seen.has(manifest.id)) continue
        seen.add(manifest.id)
        out.push({ dir, manifest, builtin })
      }
    }
    return out
  }

  private rulesOf(dir: string): Array<{ pattern: string; remark?: string }> | undefined {
    try {
      const raw = JSON.parse(readFileSync(join(dir, 'rules.json'), 'utf8')) as unknown
      if (Array.isArray(raw)) {
        return raw.filter((x): x is { pattern: string; remark?: string } => typeof (x as { pattern?: unknown }).pattern === 'string')
      }
    } catch {
      // 非规则插件
    }
    return undefined
  }

  private rewriteEntry(manifest: ManifestFile, dir: string): PluginManifest {
    const exec = this.o.execPath ?? process.execPath
    const command = /^node(\.exe)?$/i.test(manifest.entry.command) ? exec : manifest.entry.command
    const args = manifest.entry.args.map((a) => (a.startsWith('-') || a.includes('/') || a.includes('\\') ? a : join(dir, a)))
    return { ...manifest, entry: { command, args } }
  }

  async init(): Promise<void> {
    mkdirSync(this.o.userDir, { recursive: true })
    for (const { dir, manifest } of this.scan()) {
      if (this.disabled.has(manifest.id)) continue
      try {
        await this.o.host.start(this.rewriteEntry(manifest, dir))
      } catch {
        // 单个插件失败不影响其它插件
      }
    }
  }

  list(): PluginInfo[] {
    return this.scan()
      .map(({ dir, manifest, builtin }) => {
        const health = this.o.host.health(manifest.id)
        const enabled = !this.disabled.has(manifest.id)
        const rules = manifest.capabilities.includes('terminal.highlight') ? this.rulesOf(dir) : undefined
        return {
          id: manifest.id,
          name: manifest.name,
          version: manifest.version,
          ...(manifest.description === undefined ? {} : { description: manifest.description }),
          capabilities: manifest.capabilities,
          builtin,
          enabled,
          status: health?.status ?? (enabled ? 'stopped' : 'disabled'),
          restarts: health?.restarts ?? 0,
          ...(health?.lastError === undefined ? {} : { lastError: health.lastError }),
          dir,
          ...(rules === undefined ? {} : { rules }),
        }
      })
      .sort((a, b) => (a.builtin === b.builtin ? a.name.localeCompare(b.name) : a.builtin ? -1 : 1))
  }

  async install(srcDir: string): Promise<PluginInfo> {
    const manifest = this.manifestAt(srcDir)
    if (manifest === undefined) throw new Error('不是有效插件：缺少合法的 plugin.json')
    const existing = this.scan().find((x) => x.manifest.id === manifest.id)
    if (existing !== undefined) throw new Error(`插件已存在：${manifest.id}${existing.builtin ? '（内置）' : ''}`)
    mkdirSync(this.o.userDir, { recursive: true })
    const dest = join(this.o.userDir, manifest.id)
    cpSync(srcDir, dest, { recursive: true })
    this.disabled.delete(manifest.id)
    this.persist()
    await this.o.host.start(this.rewriteEntry(manifest, dest))
    const info = this.list().find((x) => x.id === manifest.id)
    if (info === undefined) throw new Error('安装后未发现插件')
    return info
  }

  async remove(id: string): Promise<void> {
    const found = this.scan().find((x) => x.manifest.id === id)
    if (found === undefined) return
    if (found.builtin) throw new Error('内置插件不能卸载（可禁用）')
    await this.o.host.stop(id)
    rmSync(found.dir, { recursive: true, force: true })
    this.disabled.delete(id)
    this.persist()
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    const found = this.scan().find((x) => x.manifest.id === id)
    if (found === undefined) throw new Error(`插件不存在：${id}`)
    if (enabled) {
      this.disabled.delete(id)
      this.persist()
      await this.o.host.start(this.rewriteEntry(found.manifest, found.dir))
    } else {
      this.disabled.add(id)
      this.persist()
      await this.o.host.stop(id)
    }
  }

  async reload(): Promise<void> {
    await this.o.host.stopAll()
    for (const { dir, manifest } of this.scan()) {
      if (this.disabled.has(manifest.id)) continue
      try {
        await this.o.host.start(this.rewriteEntry(manifest, dir))
      } catch {
        // ignore individual failures
      }
    }
  }

  /** 汇总启用中的高亮插件规则（原始格式，供渲染层本地匹配）。 */
  highlightRules(): Array<{ pattern: string; flags?: string; style: { fg?: string; bg?: string; bold?: boolean; underline?: boolean }; kinds?: string[]; remark?: string }> {
    const out: Array<{ pattern: string; flags?: string; style: { fg?: string; bg?: string; bold?: boolean; underline?: boolean }; kinds?: string[]; remark?: string }> = []
    for (const { dir, manifest } of this.scan()) {
      if (this.disabled.has(manifest.id)) continue
      if (!manifest.capabilities.includes('terminal.highlight')) continue
      const raw = this.o.host.rulesRaw(manifest.id) ?? this.rulesOf(dir) ?? []
      for (const r of raw) {
        if (typeof r?.pattern !== 'string' || r.pattern === '') continue
        out.push(r as { pattern: string; flags?: string; style: { fg?: string; bg?: string; bold?: boolean; underline?: boolean }; kinds?: string[]; remark?: string })
      }
    }
    return out
  }

  async stop(): Promise<void> {
    await this.o.host.stopAll()
  }
}
