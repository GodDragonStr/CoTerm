import { describe, expect, it } from 'vitest'
import { readSshAcceptEnv, runSshAcceptance, runSshSessionAcceptance } from './accept-ssh.js'

describe('readSshAcceptEnv', () => {
  it('缺环境变量时给出明确缺失项', () => {
    expect(() => readSshAcceptEnv({})).toThrow(/COTERM_SSH_HOST/)
  })
  it('端口解析为数字', () => {
    const env = readSshAcceptEnv({ COTERM_SSH_HOST: 'h', COTERM_SSH_PORT: '31039', COTERM_SSH_USER: 'u', COTERM_SSH_PASS: 'p' })
    expect(env.port).toBe(31039)
  })
  it('端口非法报错', () => {
    expect(() =>
      readSshAcceptEnv({ COTERM_SSH_HOST: 'h', COTERM_SSH_PORT: '0', COTERM_SSH_USER: 'u', COTERM_SSH_PASS: 'p' }),
    ).toThrow(/1–65535/)
  })
})

const live = process.env['COTERM_SSH_HOST'] !== undefined && process.env['COTERM_SSH_HOST'] !== ''

describe.skipIf(!live)('SSH 真机验收（只读）', () => {
  it('登录并执行只读命令（whoami / uname），结果可回读', async () => {
    const summary = await runSshAcceptance(readSshAcceptEnv(process.env))
    console.log(JSON.stringify({ ok: summary.ok, errors: summary.errors, tail: summary.output.slice(-400) }, null, 2))
    expect(summary.ok).toBe(true)
    expect(summary.output).toContain('root')
    expect(summary.output).toContain('Linux')
  }, 60_000)

  it('应用会话路径：命令按提示符正确结束（不超时）', async () => {
    const summary = await runSshSessionAcceptance(readSshAcceptEnv(process.env))
    console.log(JSON.stringify({ ok: summary.ok, timedOut: summary.timedOut, errors: summary.errors, tail: summary.output.slice(-300) }, null, 2))
    expect(summary.timedOut).toBe(false)
    expect(summary.ok).toBe(true)
  }, 60_000)
})
