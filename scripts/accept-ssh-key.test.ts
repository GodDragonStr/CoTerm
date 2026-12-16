import { describe, expect, it } from 'vitest'
import { readSshAcceptEnv } from './accept-ssh.js'
import { runSshKeyAcceptance } from './accept-ssh-key.js'

const live = process.env['COTERM_SSH_HOST'] !== undefined && process.env['COTERM_SSH_HOST'] !== ''

describe.skipIf(!live)('SSH 密钥登录真机验收（临时安装、必清理）', () => {
  it('私钥登录可用，且临时公钥被清理', async () => {
    const result = await runSshKeyAcceptance(readSshAcceptEnv(process.env))
    console.log(JSON.stringify(result, null, 2))
    expect(result.installed).toBe(true)
    expect(result.keyLogin).toBe(true)
    expect(result.cleaned).toBe(true)
    expect(result.errors).toEqual([])
  }, 90_000)
})
