import type { CommandExecutor, CommandResult } from '../exec/executor.js'
import type { DeviceProfile } from './profile.js'

export interface CapabilitySnapshot {
  promptFamily: string
  pagingDisable?: { cmd: string; ok: boolean }
  widthCmd?: { template: string; maxCols?: number }
  filter?: { template: string }
  deviceClockSkewMs?: number
  errorPatterns: string[]
}

type Sender = Pick<CommandExecutor, 'send'>

const MONTHS: Record<string, number> = {
  Jan: 0,
  Feb: 1,
  Mar: 2,
  Apr: 3,
  May: 4,
  Jun: 5,
  Jul: 6,
  Aug: 7,
  Sep: 8,
  Oct: 9,
  Nov: 10,
  Dec: 11,
}

const CLOCK_RE = /^(\d{2}):(\d{2}):(\d{2})\s+(?:UTC|GMT)\s+\w{3}\s+(\w{3})\s+(\d{1,2})\s+(\d{4})$/

/**
 * 解析设备时钟（实测格式 `16:34:28 UTC Tue Nov 17 2026`）为 epoch ms。
 * 必须用 `Date.UTC` 构造：设备给的是 UTC，若按本地时区解析，报告时间线会错 8 小时
 * （spec Review Focus 5）。
 */
export function parseDeviceClock(text: string): number | undefined {
  const m = CLOCK_RE.exec(text.trim())
  if (m === null) return undefined
  const hour = Number(m[1])
  const minute = Number(m[2])
  const second = Number(m[3])
  const month = MONTHS[m[4] ?? '']
  const day = Number(m[5])
  const year = Number(m[6])
  if (month === undefined) return undefined
  return Date.UTC(year, month, day, hour, minute, second)
}

/**
 * 能力探测（spec §9.2）：档案里的命令只是候选，必须"试 → 失败 → 回退"。
 * 实测依据：ZTE 认 `terminal length 0`，华为式 `screen-length 0` 直接 `%Error 140303`。
 */
export async function probeCapabilities(exec: Sender, profile: DeviceProfile, now: () => number = Date.now): Promise<CapabilitySnapshot> {
  const snapshot: CapabilitySnapshot = {
    promptFamily: profile.promptFamily[0] ?? '',
    errorPatterns: profile.errorPatterns,
  }

  for (const cmd of profile.pagingDisableCandidates) {
    const r = await exec.send(cmd, { origin: 'automation', timeoutMs: 15_000 })
    if (!r.timedOut && r.errorCode === undefined) {
      snapshot.pagingDisable = { cmd, ok: true }
      break
    }
  }

  const width = profile.widthCmdCandidates[0]
  if (width !== undefined) snapshot.widthCmd = { template: width }

  const filter = profile.filterCandidates[0]
  if (filter !== undefined) snapshot.filter = { template: filter }

  if (profile.clockCmd !== undefined) {
    const r: CommandResult = await exec.send(profile.clockCmd, { origin: 'automation', timeoutMs: 10_000 })
    const text = lastOutputText(r)
    const deviceEpoch = text === undefined ? undefined : parseDeviceClock(text)
    if (deviceEpoch !== undefined) snapshot.deviceClockSkewMs = deviceEpoch - now()
  }

  return snapshot
}

function lastOutputText(r: CommandResult): string | undefined {
  for (let i = r.lines.length - 1; i >= 0; i--) {
    const line = r.lines[i]
    if (line !== undefined && line.kind !== 'prompt' && line.kind !== 'command' && line.text.trim() !== '') return line.text
  }
  return undefined
}
