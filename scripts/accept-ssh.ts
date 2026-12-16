import { EventBus } from '@coterm/core/obs/events'
import { Metrics } from '@coterm/core/obs/metrics'
import { genericTelnet } from '@coterm/core/device/profiles/generic-telnet'
import type { CotermError } from '@coterm/core/transcript/types'
import { SshTransport } from '@coterm/transport-ssh'
import { DeviceSession } from '../packages/app-main/src/session.js'

export interface SshAcceptEnv {
  host: string
  port: number
  user: string
  pass: string
}

export interface SshAcceptSummary {
  ok: boolean
  output: string
  errors: string[]
}

/** 只从环境变量读凭据，任何情况下都不落盘。 */
export function readSshAcceptEnv(env: NodeJS.ProcessEnv): SshAcceptEnv {
  const host = env['COTERM_SSH_HOST']
  const port = env['COTERM_SSH_PORT']
  const user = env['COTERM_SSH_USER']
  const pass = env['COTERM_SSH_PASS']
  const missing = [
    host === undefined || host === '' ? 'COTERM_SSH_HOST' : undefined,
    port === undefined || port === '' ? 'COTERM_SSH_PORT' : undefined,
    user === undefined || user === '' ? 'COTERM_SSH_USER' : undefined,
    pass === undefined || pass === '' ? 'COTERM_SSH_PASS' : undefined,
  ].filter((v): v is string => v !== undefined)
  if (missing.length > 0) throw new Error(`缺少环境变量：${missing.join(', ')}`)
  const portNum = Number(port)
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) throw new Error('COTERM_SSH_PORT 必须是 1–65535')
  return { host: host as string, port: portNum, user: user as string, pass: pass as string }
}

/**
 * SSH 真机验收：用项目自己的 `SshTransport` 完成握手、密码认证、打开 shell，
 * 然后跑只读命令并等待**命令执行结果**（用 shell 展开标记区分"回显命令"与"真实执行"）。
 */
export async function runSshAcceptance(
  e: SshAcceptEnv,
  opts: { command?: string; waitMs?: number; allowLegacy?: boolean } = {},
): Promise<SshAcceptSummary> {
  const bus = new EventBus()
  const transport = new SshTransport({ bus, allowLegacyAlgorithms: opts.allowLegacy === true })
  const chunks: Buffer[] = []
  const errors: string[] = []
  const offData = transport.onData((c: Buffer) => chunks.push(c))
  const offState = transport.onState((s, err?: CotermError) => {
    if (s === 'error' && err !== undefined) errors.push(`${err.code}: ${err.message}`)
  })
  // $(echo ok) 会被 shell 展开为 ok；回显的命令行里是字面量 $(echo ok)，据此区分真实执行。
  const command = opts.command ?? 'whoami; uname -s; echo COTERM_RESULT_$(echo ok)'
  try {
    await transport.connect({
      host: e.host,
      port: e.port,
      credentials: { user: e.user, password: e.pass },
      trustHostKey: true,
      timeoutMs: 20_000,
    })
    transport.write(`${command}\n`)
    const deadline = Date.now() + (opts.waitMs ?? 5_000)
    let output = ''
    while (Date.now() < deadline) {
      output = Buffer.concat(chunks).toString('utf8')
      if (output.includes('COTERM_RESULT_ok')) break
      await new Promise((r) => setTimeout(r, 100))
    }
    return { ok: output.includes('COTERM_RESULT_ok') && errors.length === 0, output, errors }
  } finally {
    offData()
    offState()
    await transport.dispose()
  }
}

export interface SshSessionAcceptSummary {
  ok: boolean
  output: string
  timedOut: boolean
  errors: string[]
}

/**
 * 走应用真实会话路径（DeviceSession + CommandExecutor，inputMode=raw）：
 * 校验 SSH 上的命令能靠提示符正确结束（不靠固定延时，不超时）。
 */
export async function runSshSessionAcceptance(
  e: SshAcceptEnv,
  opts: { command?: string; timeoutMs?: number } = {},
): Promise<SshSessionAcceptSummary> {
  const bus = new EventBus()
  const transport = new SshTransport({ bus })
  const session = new DeviceSession({ transport, profile: genericTelnet, bus, metrics: new Metrics(), cols: 80, inputMode: 'raw' })
  const errors: string[] = []
  try {
    await session.start({ host: e.host, port: e.port, user: e.user, password: e.pass, trustHostKey: true })
    const result = await session.commandExecutor.send(opts.command ?? 'whoami; uname -s', {
      origin: 'automation',
      timeoutMs: opts.timeoutMs ?? 15_000,
    })
    const output = result.lines.map((l) => l.text).join('\n')
    return { ok: !result.timedOut && /root/.test(output) && /Linux/.test(output), output, timedOut: result.timedOut, errors }
  } finally {
    await session.dispose()
  }
}
