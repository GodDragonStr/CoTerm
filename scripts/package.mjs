#!/usr/bin/env node
// 打包：@electron/packager 产出目录，再压成 tar.gz。
// 产物名与参数纯函数化，便于单测（真正打 tar 需要 Electron 二进制，只在 CI/本地跑）。
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')

export function tarballName(version, arch) {
  return `CoTerm-${version}-linux-${arch}.tar.gz`
}

export function buildPackagerArgs({ appDir, outDir, electronVersion, arch = 'x64' }) {
  // 不用 asar：插件是独立子进程，需要能 exec 到真实文件系统上的 index.mjs，
  // 打成 asar 后子进程无法执行包内路径（高亮插件会静默失效）。
  return [
    `--out=${outDir}`,
    `--electron-version=${electronVersion}`,
    '--platform=linux',
    `--arch=${arch}`,
    '--overwrite',
    appDir,
  ]
}

/**
 * 启动器：受控/国产化环境里 $HOME 可能只读，而 Chromium 会在启动早期写
 * `$XDG_CONFIG_HOME`，写不了就直接 SIGTRAP（本机实测）。用户不会自己设这些变量，
 * 所以由启动脚本兜住：HOME 不可写时整体退回到临时目录。
 */
export function launcherScript() {
  return `#!/bin/sh
BASE=$(cd "$(dirname "$0")" && pwd)

writable_dir() {
  for cand in "$1" "$2" "$3"; do
    [ -n "$cand" ] || continue
    if mkdir -p "$cand" 2>/dev/null && [ -w "$cand" ]; then
      printf '%s' "$cand"
      return 0
    fi
  done
  return 1
}

if [ ! -w "\${HOME:-/nonexistent}" ]; then
  CT_HOME=$(writable_dir "\${XDG_RUNTIME_DIR}/coterm-home-$(id -u)" "/tmp/coterm-home-$(id -u)" "\${TMPDIR}/coterm-home-$(id -u)")
  if [ -n "$CT_HOME" ]; then
    export HOME="$CT_HOME"
    export XDG_CONFIG_HOME="$CT_HOME/.config"
    export XDG_CACHE_HOME="$CT_HOME/.cache"
    mkdir -p "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME"
  fi
fi

exec "$BASE/CoTerm" --no-sandbox "$@"
`
}

export function assertEntry(mainPath) {
  if (!existsSync(mainPath)) {
    throw new Error(`入口不存在：${mainPath} —— 先运行 npm run build`)
  }
}

async function main() {
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'))
  const appDir = join(ROOT, 'out', 'app')
  const outDir = join(ROOT, 'out', 'dist')
  assertEntry(join(appDir, 'main.cjs'))
  await mkdir(outDir, { recursive: true })

  const electronVersion = JSON.parse(await readFile(join(ROOT, 'node_modules', 'electron', 'package.json'), 'utf8')).version
  const args = buildPackagerArgs({ appDir, outDir, electronVersion })
  await new Promise((done, fail) => {
    execFile(join(ROOT, 'node_modules', '.bin', 'electron-packager'), args, { cwd: ROOT, timeout: 10 * 60_000 }, (err, so, se) => {
      if (err) fail(new Error(`packager 失败：${se || so}`))
      else done()
    })
  })

  const tar = join(outDir, tarballName(pkg.version, 'x64'))
  await writeFile(join(outDir, 'CoTerm-linux-x64', 'CoTerm.sh'), launcherScript(), { mode: 0o755 })
  await new Promise((done, fail) => {
    execFile('tar', ['-czf', tar, '-C', outDir, 'CoTerm-linux-x64'], (err) => (err ? fail(err) : done()))
  })
  console.log(`打包完成：${tar}（入口：CoTerm-linux-x64/CoTerm.sh）`)
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e.message)
    process.exit(1)
  })
}
