import { EventBus } from '@coterm/core/obs/events'
import { Metrics } from '@coterm/core/obs/metrics'
import { zteZxr10 } from '@coterm/core/device/profiles/zte-zxr10'
import type { DeviceProfile } from '@coterm/core/device/profile'
import { probeCapabilities, type CapabilitySnapshot } from '@coterm/core/device/probe'
import { TelnetTransport } from '@coterm/transport-telnet'
import { DeviceSession } from '../packages/app-main/src/session.js'

export interface AcceptEnv {
  host: string
  port: number
  user: string
  pass: string
}

export interface AcceptSummary {
  ok: boolean
  prompt: boolean
  pagingDisable: string | undefined
  versionLines: number
  deviceClockSkewMs: number | undefined
  errors: string[]
  capabilities: CapabilitySnapshot | undefined
}

/** 只从环境变量读凭据，任何情况下都不落盘。 */
export function readAcceptEnv(env: NodeJS.ProcessEnv): AcceptEnv {
  const host = env['COTERM_HOST']
  const port = env['COTERM_PORT']
  const user = env['COTERM_USER']
  const pass = env['COTERM_PASS']
  const missing = [
    host === undefined || host === '' ? 'COTERM_HOST' : undefined,
    port === undefined || port === '' ? 'COTERM_PORT' : undefined,
    user === undefined || user === '' ? 'COTERM_USER' : undefined,
    pass === undefined || pass === '' ? 'COTERM_PASS' : undefined,
  ].filter((v): v is string => v !== undefined)
  if (missing.length > 0) throw new Error(`缺少环境变量：${missing.join(', ')}`)
  const portNum = Number(port)
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) throw new Error('COTERM_PORT 必须是 1–65535')
  return { host: host as string, port: portNum, user: user as string, pass: pass as string }
}

export interface AcceptOptions {
  profile?: DeviceProfile
  versionCmd?: string
  minVersionLines?: number
}

export async function runAcceptance(e: AcceptEnv, opts: AcceptOptions = {}): Promise<AcceptSummary> {
  const profile = opts.profile ?? zteZxr10
  const versionCmd = opts.versionCmd ?? 'show version'
  const minLines = opts.minVersionLines ?? 40
  const bus = new EventBus()
  const metrics = new Metrics()
  const transport = new TelnetTransport({ bus, profile, loginTimeoutMs: 15_000 })
  const session = new DeviceSession({ transport, profile, bus, metrics, cols: 80 })
  const errors: string[] = []
  let capabilities: CapabilitySnapshot | undefined

  try {
    await session.start({ host: e.host, port: e.port, user: e.user, password: e.pass })
    const exec = session.commandExecutor
    capabilities = await probeCapabilities(exec, profile)
    const version = await exec.send(versionCmd, { origin: 'automation', timeoutMs: 20_000 })
    for (const line of version.lines) {
      if (line.kind === 'error' || /%Error\s+\d{6}/.test(line.text)) errors.push(line.text)
    }
    return {
      ok: capabilities.pagingDisable?.ok === true && version.lines.length >= minLines && errors.length === 0,
      prompt: capabilities.promptFamily.length > 0,
      pagingDisable: capabilities.pagingDisable?.cmd,
      versionLines: version.lines.length,
      deviceClockSkewMs: capabilities.deviceClockSkewMs,
      errors,
      capabilities,
    }
  } finally {
    await session.dispose()
  }
}
