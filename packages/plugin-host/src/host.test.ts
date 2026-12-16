import { describe, expect, it } from 'vitest'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PluginHost } from './host.js'
import type { PluginManifest } from '@coterm/plugin-sdk'

async function fixturePlugin(source: string): Promise<PluginManifest> {
  const dir = await mkdtemp(join(tmpdir(), 'coterm-plugin-'))
  const file = join(dir, 'plugin.mjs')
  await writeFile(file, source)
  return { id: 'fixture', name: 'fixture', version: '0.1.0', entry: { command: process.execPath, args: [file] }, capabilities: ['terminal.highlight'] }
}

const ECHO_RULES = `
process.stdin.setEncoding('utf8')
let buf = ''
process.stdin.on('data', (c) => {
  buf += c
  let i = buf.indexOf('\\n')
  while (i >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); i = buf.indexOf('\\n')
    if (!line) continue
    const req = JSON.parse(line)
    if (req.method === 'initialize') {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { rules: [{ pattern: 'DOWN', style: { fg: '#f00' } }] } }) + '\\n')
    } else if (req.method === 'boom') {
      process.exit(1)
    } else {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: 'pong' }) + '\\n')
    }
  }
})
`

describe('PluginHost', () => {
  it('启动后拿到规则，本地高亮零往返', async () => {
    const host = new PluginHost()
    const health = await host.start(await fixturePlugin(ECHO_RULES))
    expect(health.status).toBe('ready')
    const spans = host.highlight('fixture', { text: 'Gi0/1 DOWN', kind: 'output' })
    expect(spans).toHaveLength(1)
    await host.stopAll()
  })

  it('invoke 走 RPC 拿返回', async () => {
    const host = new PluginHost()
    await host.start(await fixturePlugin(ECHO_RULES))
    await expect(host.invoke('fixture', 'ping')).resolves.toBe('pong')
    await host.stopAll()
  })

  it('插件崩溃后自动重启并重新拿到规则', async () => {
    const host = new PluginHost()
    await host.start(await fixturePlugin(ECHO_RULES))
    await expect(host.invoke('fixture', 'boom')).rejects.toThrow()
    await new Promise((r) => setTimeout(r, 400))
    const health = host.health('fixture')
    expect(health?.status).toBe('ready')
    expect(health?.restarts).toBeGreaterThanOrEqual(1)
    expect(host.highlight('fixture', { text: 'DOWN', kind: 'output' })).toHaveLength(1)
    await host.stopAll()
  })

  it('调用超时不会挂住宿主（超时后仍能继续用）', async () => {
    const neverReply = ECHO_RULES.replace(
      "} else {",
      "} else if (req.method === 'slow') {\n      /* 故意不回包 */\n    } else {",
    )
    const host = new PluginHost({ maxCallMs: 400 })
    await host.start(await fixturePlugin(neverReply))
    await expect(host.invoke('fixture', 'slow')).rejects.toThrow(/timeout/)
    await expect(host.invoke('fixture', 'ping')).resolves.toBe('pong')
    await host.stopAll()
  })

  it('连续超时达到上限后熔断禁用，不再拖累主进程', async () => {
    const neverReply = ECHO_RULES.replace(
      "} else {",
      "} else if (req.method === 'slow') {\n      /* 故意不回包 */\n    } else {",
    )
    const host = new PluginHost({ maxCallMs: 400, maxFailures: 2 })
    await host.start(await fixturePlugin(neverReply))
    await expect(host.invoke('fixture', 'slow')).rejects.toThrow()
    await expect(host.invoke('fixture', 'slow')).rejects.toThrow()
    expect(host.health('fixture')?.status).toBe('disabled')
    await expect(host.invoke('fixture', 'ping')).rejects.toThrow(/unavailable|not found/)
    await host.stopAll()
  })
})
