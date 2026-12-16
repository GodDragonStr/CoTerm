#!/usr/bin/env node
// 参考插件：最小可用高亮插件。只实现 initialize（返回规则），规则由宿主本地编译。
// 任何语言都能照这个协议写：一行一个 JSON，收到请求回同 id 的响应。
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const rules = JSON.parse(readFileSync(join(HERE, 'rules.json'), 'utf8'))

function reply(message) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: null })}\n`)
}

let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buffer += chunk
  let index = buffer.indexOf('\n')
  while (index >= 0) {
    const line = buffer.slice(0, index).trim()
    buffer = buffer.slice(index + 1)
    index = buffer.indexOf('\n')
    if (line === '') continue

    let request
    try {
      request = JSON.parse(line)
    } catch {
      continue
    }

    if (request.method === 'initialize') {
      process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: request.id, result: { rules } })}\n`)
    } else if (request.method === 'ping') {
      reply(request)
    } else {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: request.id, error: { code: -32601, message: `unknown method: ${request.method}` } })}\n`,
      )
    }
  }
})
