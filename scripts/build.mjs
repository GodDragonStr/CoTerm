#!/usr/bin/env node
// 用 esbuild 打三份产物：主进程 cjs、preload cjs、渲染层 iife，外加 index.html。
import { build } from 'esbuild'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'out', 'app')

async function main() {
  await rm(OUT, { recursive: true, force: true })
  await mkdir(join(OUT, 'renderer'), { recursive: true })

  await build({
    entryPoints: [join(ROOT, 'packages/app-main/src/main.ts')],
    outfile: join(OUT, 'main.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['electron', 'node-pty', 'cpu-features'],
    sourcemap: true,
  })

  await build({
    entryPoints: [join(ROOT, 'packages/app-main/src/preload.ts')],
    outfile: join(OUT, 'preload.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['electron'],
    sourcemap: true,
  })

  await build({
    entryPoints: [join(ROOT, 'packages/app-renderer/src/main.tsx')],
    outfile: join(OUT, 'renderer', 'bundle.js'),
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'chrome120',
    jsx: 'automatic',
    // 把 CSS 当字符串导入（global-styles 里注入 <style>），避免 outfile 产生额外的 .css 产物
    loader: { '.css': 'text' },
    sourcemap: true,
  })

  await cp(join(ROOT, 'packages/app-renderer/src/index.html'), join(OUT, 'renderer', 'index.html'))
  await cp(join(ROOT, 'plugins'), join(OUT, 'plugins'), { recursive: true })
  await cp(join(ROOT, 'assets/icons/coterm-512.png'), join(OUT, 'icon.png'))

  // @electron/packager 需要 app 目录自带 manifest（缺了会直接拒绝打包）
  const root = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'))
  await writeFile(
    join(OUT, 'package.json'),
    JSON.stringify({ name: 'coterm', productName: 'CoTerm', version: root.version, main: 'main.cjs' }, null, 2),
  )
  await writeFile(
    join(OUT, 'build.json'),
    JSON.stringify({ builtAt: new Date().toISOString(), version: root.version }, null, 2),
  )
  console.log(`构建完成：${OUT} · ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
