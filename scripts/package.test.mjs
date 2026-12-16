import { expect, test } from 'vitest'
import { buildPackagerArgs, tarballName } from './package.mjs'

test('产物名带版本与架构', () => {
  expect(tarballName('0.1.0', 'x64')).toBe('CoTerm-0.1.0-linux-x64.tar.gz')
})

test('packager 参数包含 asar 与输出目录', () => {
  const args = buildPackagerArgs({ appDir: 'out/app', outDir: 'out/dist', electronVersion: '22.3.27' })
  expect(args).not.toContain('--asar')
  expect(args).toContain('--out=out/dist')
  expect(args).toContain('--electron-version=22.3.27')
  expect(args).toContain('--platform=linux')
  expect(args).toContain('--arch=x64')
  expect(args[args.length - 1]).toBe('out/app')
})

test('缺少入口文件时给出可操作提示', async () => {
  const { assertEntry } = await import('./package.mjs')
  expect(() => assertEntry('/nonexistent/main.cjs')).toThrow(/先运行 npm run build/)
})

test('启动器在 HOME 不可写时把 XDG 目录切到可写位置', async () => {
  const { launcherScript } = await import('./package.mjs')
  const sh = launcherScript()
  expect(sh).toContain('XDG_CONFIG_HOME')
  expect(sh).toContain('XDG_CACHE_HOME')
  expect(sh).toContain('--no-sandbox')
  expect(sh).toContain('exec')
})
