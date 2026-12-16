import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LocalShellTransport, type PtyLike, type PtyModule } from './transport.js'

class FakePty implements PtyLike {
  readonly pid = 4242
  written: string[] = []
  sizes: Array<[number, number]> = []
  killed = false
  private dataCb: ((d: string) => void) | undefined
  private exitCb: ((e: { exitCode?: number; signal?: number }) => void) | undefined
  onData(cb: (data: string) => void): void {
    this.dataCb = cb
  }
  onExit(cb: (e: { exitCode?: number; signal?: number }) => void): void {
    this.exitCb = cb
  }
  write(data: string): void {
    this.written.push(data)
  }
  resize(cols: number, rows: number): void {
    this.sizes.push([cols, rows])
  }
  kill(): void {
    this.killed = true
  }
  emitData(d: string): void {
    this.dataCb?.(d)
  }
  emitExit(): void {
    this.exitCb?.({ exitCode: 0 })
  }
}

function fakeModule(pty: FakePty, calls: Array<{ file: string; args: string[]; opts: { name: string; cols: number; rows: number; cwd: string; env: Record<string, string> } }> ): PtyModule {
  return {
    spawn(file, args, opts) {
      calls.push({ file, args, opts })
      return pty
    },
  }
}

describe('LocalShellTransport', () => {
  it('spawn PTY（默认 shell/TERM=256色），转发数据/写/缩放/退出', async () => {
    const pty = new FakePty()
    const calls: Array<{ file: string; args: string[]; opts: { name: string; cols: number; rows: number; cwd: string; env: Record<string, string> } }> = []
    const t = new LocalShellTransport({ shell: '/bin/bash', ptyModule: fakeModule(pty, calls), configDir: mkdtempSync(join(tmpdir(), 'coterm-shim-')) })
    const states: string[] = []
    const chunks: string[] = []
    t.onState((s) => states.push(s))
    t.onData((c) => chunks.push(c.toString('utf8')))

    await t.connect({ cols: 120, rows: 40 })
    expect(calls).toHaveLength(1)
    expect(calls[0].file).toBe('/bin/bash')
    expect(calls[0].opts.name).toBe('xterm-256color')
    expect(calls[0].opts.cols).toBe(120)
    expect(calls[0].opts.rows).toBe(40)
    expect(calls[0].opts.env['TERM']).toBe('xterm-256color')
    expect(states).toContain('ready')

    pty.emitData('hello')
    expect(chunks).toEqual(['hello'])

    t.write('ls\r')
    expect(pty.written).toEqual(['ls\r'])

    t.resize(100, 30)
    expect(pty.sizes).toEqual([[100, 30]])

    pty.emitExit()
    expect(states).toContain('closed')
  })

  it('PTY 加载/启动失败 → 进入 error 且抛出清晰错误', async () => {
    const failing: PtyModule = {
      spawn() {
        throw new Error('mock spawn failure')
      },
    }
    const t = new LocalShellTransport({ ptyModule: failing })
    const states: string[] = []
    t.onState((s) => states.push(s))
    await expect(t.connect()).rejects.toThrow(/mock spawn failure/)
    expect(states).toContain('error')
  })

  it('dispose 杀掉 PTY 并进入 closed', async () => {
    const pty = new FakePty()
    const t = new LocalShellTransport({ shell: '/bin/sh', ptyModule: fakeModule(pty, []) })
    await t.connect()
    await t.dispose()
    expect(pty.killed).toBe(true)
  })

  it('zsh：注入 ZDOTDIR shim 与 -i，提示符含缩写路径占位 %~', async () => {
    const pty = new FakePty()
    const calls: Array<{ file: string; args: string[]; opts: { name: string; cols: number; rows: number; cwd: string; env: Record<string, string> } }> = []
    const configDir = mkdtempSync(join(tmpdir(), 'coterm-shim-'))
    const t = new LocalShellTransport({ shell: '/usr/bin/zsh', ptyModule: fakeModule(pty, calls), configDir })
    await t.connect()
    expect(calls[0].args).toContain('-i')
    const zdotdir = calls[0].opts.env['ZDOTDIR']
    expect(zdotdir).toBeDefined()
    const shim = readFileSync(join(zdotdir as string, '.zshrc'), 'utf8')
    expect(shim).toContain('%~')
    expect(shim).toContain('zsh-autosuggestions')
    expect(shim).toContain('zsh-syntax-highlighting')
  })
})
