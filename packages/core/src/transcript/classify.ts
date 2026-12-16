import { matchesError, matchesPrompt, type DeviceProfile } from '../device/profile.js'
import type { LineKind, TranscriptLine } from './types.js'

/**
 * 硬折行回填：设备在列宽边界处直接换行（ZTE 实测 80 列，且会把单词劈开），
 * 这种"行"不是逻辑行，必须标记出来，供 UI 留灰空行号槽、分析层无损重排。
 *
 * 判定条件全部满足才算折行：
 * - 可见长度恰好等于列宽
 * - 下一行存在、非空、且不是提示符（否则是恰好 80 列宽的完整输出）
 */
export function applyWrapLookahead(lines: TranscriptLine[], cols: number): void {
  for (let i = 0; i < lines.length - 1; i++) {
    const line = lines[i]
    const next = lines[i + 1]
    if (line === undefined || next === undefined) continue
    if (line.wrapped) continue
    if (line.text.length !== cols) continue
    if (next.text === '') continue
    if (next.kind === 'prompt') continue
    line.wrapped = true
  }
}

export interface ClassifyInput {
  text: string
  isFirstLine: boolean
  pendingCommand?: string
  profile: DeviceProfile
}

/**
 * 行类型判定，顺序即优先级：banner → error → prompt → command → output。
 *
 * 无 pending 命令时到达的普通行一律是 `output`（可能是设备主动推送的
 * syslog/告警），由 `CommandExecutor` 侧保证其 `cmdId` 为 undefined
 * （spec Review Focus 3：不产生幽灵命令）。
 */
export function classifyLine(input: ClassifyInput): LineKind {
  const { text, isFirstLine, pendingCommand, profile } = input

  // 设备会主动推送告警（ZTE：`An alarm ... occurred`、`%BOARD% ...`），
  // 这些行不属于任何命令，必须单独归类，否则会污染命令输出与审计。
  if (isAsyncNotice(text)) return 'system'
  // 顺序很重要：设备不出 banner 时，第一行可能就是提示符或错误行（M1 评审项）
  if (matchesError(text, profile)) return 'error'
  if (matchesPrompt(text, profile)) return 'prompt'
  if (isFirstLine && pendingCommand === undefined) return 'banner'
  if (pendingCommand !== undefined && normalize(text) === normalize(pendingCommand)) return 'command'
  return 'output'
}

/** 设备主动推送的异步通知（告警/日志），不属于当前命令的输出。 */
export function isAsyncNotice(text: string): boolean {
  return (
    /^An alarm \d+/.test(text) ||
    /^%BOARD%/.test(text) ||
    /^%[A-Z]+-\d+-[A-Z]+/.test(text) ||
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(text)
  )
}

function normalize(text: string): string {
  return text.trim().replace(/\s+/g, ' ')
}
