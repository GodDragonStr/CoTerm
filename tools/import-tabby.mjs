#!/usr/bin/env node
// 把 Tabby highlight 配置转成本项目的高亮规则文件。
// 用法：node tools/import-tabby.mjs <tabby.json> [out.json]
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 与 packages/plugin-sdk/src/tabby.ts 的 importTabbyConfig 保持同一套约定。 */
export function importTabbyConfig(config) {
  const rules = []
  let skipped = 0
  for (const keyword of config.keywords ?? []) {
    if (keyword.enabled === false || typeof keyword.text !== 'string' || keyword.text.trim() === '') {
      skipped += 1
      continue
    }
    const pattern = keyword.isRegExp === false ? escapeRegex(keyword.text) : keyword.text
    const flags = keyword.isCaseSensitive === false ? 'i' : ''
    const style = {}
    if (keyword.foreground !== false && typeof keyword.foregroundColor === 'string') style.fg = keyword.foregroundColor
    if (keyword.background === true && typeof keyword.backgroundColor === 'string') style.bg = keyword.backgroundColor
    if (keyword.bold === true) style.bold = true
    try {
      new RegExp(pattern, flags)
    } catch {
      skipped += 1
      continue
    }
    rules.push({ pattern, ...(flags === '' ? {} : { flags }), style, ...(keyword.remark ? { remark: keyword.remark } : {}) })
  }
  return { name: config.name ?? 'imported', rules, skipped }
}

const [, , input, output] = process.argv
if (input !== undefined) {
  const config = JSON.parse(await readFile(input, 'utf8'))
  const { name, rules, skipped } = importTabbyConfig(config)
  const out = output ?? resolve(ROOT, 'plugins/highlighter-rules/rules.json')
  await writeFile(out, `${JSON.stringify(rules, null, 2)}\n`, 'utf8')
  console.log(`导入「${name}」：${rules.length} 条规则，跳过 ${skipped} 条 → ${out}`)
}
