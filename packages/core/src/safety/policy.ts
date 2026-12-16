/**
 * 危险命令策略（spec §7）。MCP/Agent 下发命令前先过这里：
 * - deny：直接拒绝，永不发送；
 * - confirm：进入人工审批，确认后才发送；
 * - allow：直接发送。
 *
 * 判定为"整条命令"级别、大小写不敏感。默认名单锚定在命令起始位置，
 * 避免 `show reload-counter` 这类只读命令被误判为危险命令。
 */

export type PolicyDecision = 'allow' | 'confirm' | 'deny'

export interface PolicyConfig {
  /** 命中即进入人工审批的正则源（大小写不敏感）。 */
  confirm?: string[]
  /** 命中即直接拒绝的正则源（大小写不敏感）。 */
  deny?: string[]
}

const DEFAULT_CONFIRM: string[] = [
  '^\\s*(reload|reboot|reset|format|delete|undo|erase|shutdown)\\b',
  '^\\s*write\\s+erase\\b',
  '^\\s*commit\\b',
  '^\\s*no\\s',
]

export class CommandPolicy {
  private readonly confirm: RegExp[]
  private readonly deny: RegExp[]

  constructor(config: PolicyConfig = {}) {
    this.confirm = compile(config.confirm ?? DEFAULT_CONFIRM)
    this.deny = compile(config.deny ?? [])
  }

  check(command: string): PolicyDecision {
    const cmd = command.trim()
    if (cmd === '') return 'allow'
    if (this.deny.some((re) => re.test(cmd))) return 'deny'
    if (this.confirm.some((re) => re.test(cmd))) return 'confirm'
    return 'allow'
  }
}

function compile(patterns: string[]): RegExp[] {
  const out: RegExp[] = []
  for (const pattern of patterns) {
    try {
      out.push(new RegExp(pattern, 'i'))
    } catch {
      // 坏正则只跳过该条，不拖垮整条策略
    }
  }
  return out
}
