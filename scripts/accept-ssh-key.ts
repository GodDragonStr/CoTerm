import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventBus } from '@coterm/core/obs/events'
import { SshTransport } from '@coterm/transport-ssh'
import type { SshAcceptEnv } from './accept-ssh.js'

export interface SshKeyAcceptResult {
  installed: boolean
  keyLogin: boolean
  cleaned: boolean
  errors: string[]
}

async function runShell(
  e: SshAcceptEnv,
  creds: { password?: string; privateKey?: Buffer },
  command: string,
  waitMs = 2500,
): Promise<string> {
  const bus = new EventBus()
  const transport = new SshTransport({ bus })
  const chunks: Buffer[] = []
  const off = transport.onData((c) => chunks.push(c))
  try {
    await transport.connect({
      host: e.host,
      port: e.port,
      credentials: {
        user: e.user,
        password: creds.password ?? '',
        ...(creds.privateKey === undefined ? {} : { privateKey: creds.privateKey }),
      },
      trustHostKey: true,
      timeoutMs: 20_000,
    })
    transport.write(`${command}\n`)
    const deadline = Date.now() + waitMs
    let out = ''
    while (Date.now() < deadline) {
      out = Buffer.concat(chunks).toString('utf8')
      await new Promise((r) => setTimeout(r, 100))
    }
    return out
  } finally {
    off()
    await transport.dispose()
  }
}

/**
 * 真实密钥登录验收（只改 `~/.ssh/authorized_keys` 一行，且 finally 必删）：
 * 1) 生成一次性 ed25519 密钥；2) 密码登录安装公钥；3) 私钥登录执行 whoami；
 * 4) 密码登录删除该行并校验已移除；5) 删除本地临时密钥。
 */
export async function runSshKeyAcceptance(e: SshAcceptEnv): Promise<SshKeyAcceptResult> {
  const errors: string[] = []
  const dir = mkdtempSync(join(tmpdir(), 'coterm-key-'))
  const keyPath = join(dir, 'id_ed25519')
  const marker = `coterm-e2e-${randomUUID()}`
  let installed = false
  let keyLogin = false
  let cleaned = false
  try {
    execFileSync('ssh-keygen', ['-t', 'ed25519', '-N', '', '-C', marker, '-f', keyPath], { stdio: 'ignore' })
    const pub = readFileSync(`${keyPath}.pub`, 'utf8').trim()
    const install = await runShell(
      e,
      { password: e.pass },
      `mkdir -p ~/.ssh && chmod 700 ~/.ssh && touch ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys && (grep -qF '${marker}' ~/.ssh/authorized_keys || printf '%s\\n' '${pub}' >> ~/.ssh/authorized_keys) && echo INSTALL_$(echo OK)`,
    )
    installed = install.includes('INSTALL_OK')
    if (!installed) errors.push('安装公钥未确认')

    const key = readFileSync(keyPath)
    const login = await runShell(e, { privateKey: key }, 'echo KEYLOGIN_$(whoami)_$(echo OK)')
    keyLogin = login.includes('KEYLOGIN_root_OK')
    if (!keyLogin) errors.push('私钥登录失败')
  } catch (err) {
    errors.push((err as Error).message)
  } finally {
    try {
      await runShell(e, { password: e.pass }, `sed -i '/${marker}/d' ~/.ssh/authorized_keys && echo CLEAN_$(echo OK)`)
      const verify = await runShell(
        e,
        { password: e.pass },
        `if grep -qF '${marker}' ~/.ssh/authorized_keys; then echo STILL_$(echo PRESENT); else echo GONE_$(echo OK); fi`,
      )
      cleaned = verify.includes('GONE_OK') && !verify.includes('STILL_PRESENT')
      if (!cleaned) errors.push('清理校验未通过（公钥可能残留）')
    } catch (err) {
      errors.push(`清理失败：${(err as Error).message}`)
    }
    rmSync(dir, { recursive: true, force: true })
  }
  return { installed, keyLogin, cleaned, errors }
}
