import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PluginHost } from '@coterm/plugin-host'
import { PluginManager } from './plugins.js'

class StubHost {
  started = new Map<string, { entry: { command: string; args: string[] } }>()
  async start(m: { id: string; entry: { command: string; args: string[] } }): Promise<void> {
    this.started.set(m.id, { entry: m.entry })
  }
  async stop(id: string): Promise<void> {
    this.started.delete(id)
  }
  async stopAll(): Promise<void> {
    this.started.clear()
  }
  highlight(): [] {
    return []
  }
  rulesRaw(id: string): Array<{ pattern: string; style: { fg: string }; remark?: string }> | undefined {
    return id === 'highlighter-rules' ? [{ pattern: 'ERROR', style: { fg: '#ff0000' }, remark: 'err' }] : undefined
  }
  health(id: string): { id: string; status: 'ready'; restarts: number } | undefined {
    return this.started.has(id) ? { id, status: 'ready', restarts: 0 } : undefined
  }
}

async function writePlugin(dir: string, id: string, name: string, extra: Record<string, unknown> = {}): Promise<void> {
  await mkdir(dir, { recursive: true })
  await writeFile(
    join(dir, 'plugin.json'),
    JSON.stringify({ id, name, version: '0.1.0', entry: { command: 'node', args: ['index.mjs'] }, capabilities: ['terminal.highlight'], ...extra }),
    'utf8',
  )
  await writeFile(join(dir, 'index.mjs'), '', 'utf8')
}

let root: string
let builtinDir: string
let userDir: string
let stateFile: string
let host: StubHost

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'coterm-plugins-'))
  builtinDir = join(root, 'builtin')
  userDir = join(root, 'user')
  stateFile = join(root, 'plugins.json')
  host = new StubHost()
  await writePlugin(join(builtinDir, 'highlighter-rules'), 'highlighter-rules', '正则高亮', { description: '原生高亮' })
  await writeFile(join(builtinDir, 'highlighter-rules', 'rules.json'), JSON.stringify([{ pattern: 'ERROR', remark: '错误' }]), 'utf8')
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function manager(): PluginManager {
  return new PluginManager({ host: host as unknown as PluginHost, builtinDir, userDir, stateFile })
}

describe('PluginManager', () => {
  it('列出内置插件（含规则），init 启动并重写 node 入口', async () => {
    const m = manager()
    const list = m.list()
    expect(list).toHaveLength(1)
    expect(list[0]?.builtin).toBe(true)
    expect(list[0]?.rules?.[0]?.pattern).toBe('ERROR')
    await m.init()
    const started = host.started.get('highlighter-rules')
    expect(started).toBeDefined()
    expect(started?.entry.command).toBe(process.execPath)
    expect(started?.entry.args[0]).toContain('index.mjs')
  })

  it('禁用持久化：重启后仍为禁用且不启动', async () => {
    const m = manager()
    await m.init()
    await m.setEnabled('highlighter-rules', false)
    expect(host.started.has('highlighter-rules')).toBe(false)
    const m2 = manager()
    expect(m2.list()[0]?.enabled).toBe(false)
    await m2.init()
    expect(host.started.has('highlighter-rules')).toBe(false)
    await m2.setEnabled('highlighter-rules', true)
    expect(host.started.has('highlighter-rules')).toBe(true)
  })

  it('安装第三方插件并卸载', async () => {
    const m = manager()
    const src = join(root, 'src-plugin')
    await writePlugin(src, 'demo-plugin', '示例插件', { capabilities: [] })
    const info = await m.install(src)
    expect(info.builtin).toBe(false)
    expect(info.enabled).toBe(true)
    expect(existsSync(join(userDir, 'demo-plugin', 'plugin.json'))).toBe(true)
    expect(host.started.has('demo-plugin')).toBe(true)
    expect(m.list().some((p) => p.id === 'demo-plugin')).toBe(true)
    await expect(m.install(src)).rejects.toThrow(/已存在/)
    await m.remove('demo-plugin')
    expect(existsSync(join(userDir, 'demo-plugin'))).toBe(false)
    expect(m.list().some((p) => p.id === 'demo-plugin')).toBe(false)
  })

  it('highlightRules 汇总启用插件的规则，禁用后为空', async () => {
    const m = manager()
    await m.init()
    expect(m.highlightRules().some((r) => r.pattern === 'ERROR')).toBe(true)
    await m.setEnabled('highlighter-rules', false)
    expect(m.highlightRules()).toEqual([])
  })

  it('内置插件不可卸载；无效目录安装报错', async () => {    const m = manager()
    await expect(m.remove('highlighter-rules')).rejects.toThrow(/内置/)
    const bad = join(root, 'bad')
    await mkdir(bad, { recursive: true })
    await expect(m.install(bad)).rejects.toThrow(/有效插件/)
  })
})
