#!/usr/bin/env node
// 将 CoTerm 的本地 stdio MCP 桥写入 opencode 用户配置（幂等，可重复执行）。
// 详细说明与变更同步约定见 docs/OPENCODE_MCP.md。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PROXY = join(ROOT, 'scripts', 'coterm-mcp-proxy.mjs')
const QUICKSTART_DISCOVERY = join(ROOT, '.cache/home/.coterm/mcp.json')

function option(name) {
  const index = process.argv.indexOf(name)
  if (index < 0) return undefined
  const value = process.argv[index + 1]
  if (value === undefined || value.startsWith('--')) throw new Error(`${name} 需要一个参数`)
  return value
}

function defaultConfigPath() {
  const base = join(homedir(), '.config', 'opencode')
  const jsonc = join(base, 'opencode.jsonc')
  return existsSync(jsonc) ? jsonc : join(base, 'opencode.json')
}

/** 去掉 JSONC 的 // 与 /* *\/ 注释（尊重字符串），解析后由脚本重新格式化为标准 JSON。 */
function parseJsonc(text) {
  let out = ''
  let inString = false
  let quote = ''
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    const next = text[i + 1]
    if (inString) {
      out += ch
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === quote) inString = false
      continue
    }
    if (ch === '"' || ch === "'") {
      inString = true
      quote = ch
      out += ch
      continue
    }
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i += 1
      out += '\n'
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1
      i += 1
      continue
    }
    out += ch
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'))
}

function readConfig(configPath) {
  if (!existsSync(configPath)) return { $schema: 'https://opencode.ai/config.json', mcp: {} }
  const raw = readFileSync(configPath, 'utf8')
  const parsed = parseJsonc(raw)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error(`配置不是 JSON 对象：${configPath}`)
  if (parsed.mcp === undefined) parsed.mcp = {}
  if (typeof parsed.mcp !== 'object' || parsed.mcp === null || Array.isArray(parsed.mcp)) throw new Error('配置中的 mcp 必须是对象')
  return parsed
}

function writeConfig(configPath, config) {
  mkdirSync(dirname(configPath), { recursive: true })
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
}

async function checkProxy(discovery) {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js')
  const transport = new StdioClientTransport({
    command: 'node',
    args: [PROXY, ...(discovery === undefined ? [QUICKSTART_DISCOVERY] : [discovery])],
  })
  const client = new Client({ name: 'coterm-opencode-setup-check', version: '0.1.0' })
  try {
    await client.connect(transport)
    const tools = await client.listTools()
    console.log(`[check] CoTerm MCP 可连通：${tools.tools.length} 个工具`)
  } catch (err) {
    throw new Error(`无法连接 CoTerm MCP（请先启动 CoTerm 并确认 mcp.json 已更新）：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    await client.close().catch(() => undefined)
  }
}

async function main() {
  const args = process.argv.slice(2)
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`用法：node scripts/setup-opencode-mcp.mjs [选项]
  --config <path>     指定 opencode 配置路径（默认 ~/.config/opencode/opencode.jsonc 或 .json）
  --discovery <path>  指定写入配置的 mcp.json 候选路径（默认 quickstart 路径）
  --remove            删除配置中的 mcp.coterm
  --check             写入后立即通过代理验证 tools/list（需先启动 CoTerm）
  说明：脚本会重写配置为 2 空格缩进的 JSON，JSONC 注释不会保留。`)
    return
  }
  const configPath = resolve(option('--config') ?? defaultConfigPath())
  const discovery = resolve(option('--discovery') ?? QUICKSTART_DISCOVERY)
  const config = readConfig(configPath)
  if (args.includes('--remove')) {
    if (config.mcp.coterm !== undefined) delete config.mcp.coterm
    writeConfig(configPath, config)
    console.log(`[ok] 已从 ${configPath} 删除 mcp.coterm`)
    return
  }
  config.mcp.coterm = {
    type: 'local',
    command: ['node', PROXY, discovery],
    enabled: true,
  }
  writeConfig(configPath, config)
  console.log(`[ok] 已写入 ${configPath} 的 mcp.coterm`)
  console.log(`     proxy: ${PROXY}`)
  console.log(`     discovery 候选: ${discovery}`)
  console.log('     请先启动 CoTerm，再退出并重启 opencode（配置仅在启动时加载）')
  if (args.includes('--check')) await checkProxy(discovery)
}

main().catch((err) => {
  console.error(`[error] ${err instanceof Error ? err.message : String(err)}`)
  process.exitCode = 1
})
