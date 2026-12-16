#!/usr/bin/env node
// Electron 版本探针：在基线机上实测候选主版本能否开窗并截图。
// 结论写入 out/electron-probe/report.json。
import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const OUT = join(ROOT, 'out', 'electron-probe')
const CACHE = join(ROOT, '.cache', 'npm')
// 基线机 $HOME 只读：fontconfig/NSS 都要可写的 HOME
const FAKE_HOME = join(ROOT, '.cache', 'home')
const REGISTRY = process.env.COTERM_NPM_REGISTRY ?? 'https://registry.npmmirror.com'
const MIRROR = process.env.ELECTRON_MIRROR ?? 'https://npmmirror.com/mirrors/electron/'
// 基线机的 $HOME 只读，Electron 安装脚本默认写 ~/.cache/electron 会 EROFS
const ELECTRON_CACHE = join(ROOT, '.cache', 'electron')
const CANDIDATES = [22, 28, 30]

/** 把一次探针尝试的 stderr + 退出码归类，供报告与后续人工判断使用。 */
export function classifyProbe(stderr, code) {
  const s = String(stderr ?? '')
  if (code === null || code === undefined) return 'timeout'
  if (/GLIBC_[0-9.]+ not found/.test(s)) return 'glibc'
  if (/error while loading shared libraries:\s*(\S+)/.test(s)) return 'lib'
  if (/EROFS/.test(s) || /read-only file system/.test(s)) return 'cache'
  if (code === 0) return 'ok'
  if (/(GPU|sandbox|zygote|render|cannot open display|X11)/i.test(s)) return 'render'
  return 'other'
}

function run(cmd, args, opts = {}) {
  return new Promise((done) => {
    execFile(cmd, args, { timeout: 15 * 60_000, ...opts }, (err, stdout, stderr) => {
      const timedOut = err?.killed === true || err?.signal === 'SIGTERM'
      done({
        code: err ? (timedOut ? null : (err.code ?? 1)) : 0,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? ''),
      })
    })
  })
}

async function probeVersion(major) {
  const dir = join(OUT, String(major))
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: `probe-${major}`, private: true, version: '0.0.0' }, null, 2))

  const install = await run(
    'npm',
    ['install', `electron@${major}`, '--no-audit', '--no-fund', `--cache=${CACHE}`, `--registry=${REGISTRY}`],
    { cwd: dir, env: { ...process.env, ELECTRON_MIRROR: MIRROR, ELECTRON_CACHE, electron_config_cache: ELECTRON_CACHE } },
  )
  if (install.code !== 0) {
    return {
      version: major,
      outcome: classifyProbe(install.stderr, install.code),
      stage: 'install',
      detail: install.stderr.slice(-600),
    }
  }

  // 直接调 dist/electron：npm 的 .bin 垫片会多套一层 Node 进程，实测会 SIGTRAP
  const bin = join(dir, 'node_modules', 'electron', 'dist', 'electron')
  const launch = await run(bin, ['--no-sandbox', join(HERE, 'probe-electron-main.cjs')], {
    cwd: dir,
    env: {
      ...process.env,
      HOME: FAKE_HOME,
      XDG_CACHE_HOME: join(ROOT, '.cache', 'xdg-cache'),
      XDG_CONFIG_HOME: join(ROOT, '.cache', 'xdg-config'),
      COTERM_PROBE_SHOT: join(dir, 'shot.png'),
      ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
    },
  })
  let report = {}
  try {
    report = JSON.parse(await readFile(join(dir, 'probe.json'), 'utf8'))
  } catch {
    report = {}
  }
  // 判据以产物为准：能写出 probe.json 且截图非空，就证明"能开窗、能截图"。
  // Electron 在本机即便 app.exit(0) 也会因 GPU/子进程回收以退出码 1 结束，
  // 只按退出码判定会把唯一可用的版本误判为不可用（实测 22 产物完好、exit=1）。
  const ok = typeof report.shotBytes === 'number' && report.shotBytes > 0
  return {
    version: major,
    outcome: ok ? 'ok' : classifyProbe(launch.stderr, launch.code),
    exitCode: launch.code,
    stage: 'launch',
    stdout: launch.stdout.slice(-400),
    ...report,
    detail: launch.code === 0 ? undefined : launch.stderr.slice(-600),
  }
}

async function main() {
  await mkdir(OUT, { recursive: true })
  const results = []
  for (const major of CANDIDATES) {
    process.stderr.write(`--- probing electron ${major} ---\n`)
    results.push(await probeVersion(major))
  }
  await writeFile(join(OUT, 'report.json'), JSON.stringify({ probedAt: new Date().toISOString(), results }, null, 2))
  console.log(JSON.stringify(results, null, 2))
  const ok = results.filter((r) => r.outcome === 'ok')
  if (ok.length === 0) {
    console.error('没有可用的 Electron 版本；按计划停止并回到 spec §4.3 讨论备选方案。')
    process.exit(1)
  }
  console.log(`可用版本：${ok.map((r) => r.version).join(', ')}；建议锁定 ${ok[ok.length - 1].version}`)
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e)
    process.exit(1)
  })
}
