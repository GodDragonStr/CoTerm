import { randomUUID } from 'node:crypto'
import type { Actor } from '@coterm/core/transcript/types'

export type ApprovalDecision = 'approve' | 'reject'
export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired'

export interface ApprovalRequest {
  approvalId: string
  sessionId: string
  actor: Actor
  command: string
  reason: string
  createdAt: number
  expiresAt: number
  status: ApprovalStatus
}

export interface ApprovalQueueOptions {
  now?: () => number
  /** 人类未在时限内确认时自动拒绝（默认 60s）。 */
  defaultTimeoutMs?: number
}

export interface ApprovalRequestInput {
  sessionId: string
  actor: Actor
  command: string
  reason: string
  timeoutMs?: number
}

/**
 * 危险命令的人工审批队列（spec §7）。
 *
 * Agent 命中 confirm 策略时把命令挂起在这里：UI 展示待确认卡片，
 * 人类 approve/reject 后结算；超时自动拒绝，绝不默认放行。
 */
export class ApprovalQueue {
  private readonly items = new Map<string, ApprovalRequest>()
  private readonly waiters = new Map<string, (status: ApprovalStatus) => void>()
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly now: () => number
  private readonly defaultTimeoutMs: number

  constructor(o: ApprovalQueueOptions = {}) {
    this.now = o.now ?? Date.now
    this.defaultTimeoutMs = o.defaultTimeoutMs ?? 60_000
  }

  /**
   * 挂起一条待审批命令。
   * @param onChange 命令入队时回调（供宿主发事件、通知 UI）
   */
  request(input: ApprovalRequestInput, onChange?: (r: ApprovalRequest) => void): { approvalId: string; result: Promise<ApprovalStatus> } {
    const approvalId = randomUUID()
    const createdAt = this.now()
    const timeoutMs = input.timeoutMs ?? this.defaultTimeoutMs
    const req: ApprovalRequest = {
      approvalId,
      sessionId: input.sessionId,
      actor: input.actor,
      command: input.command,
      reason: input.reason,
      createdAt,
      expiresAt: createdAt + timeoutMs,
      status: 'pending',
    }
    this.items.set(approvalId, req)
    onChange?.(req)

    const result = new Promise<ApprovalStatus>((resolve) => {
      this.waiters.set(approvalId, resolve)
      const timer = setTimeout(() => this.settle(approvalId, 'expired'), timeoutMs)
      this.timers.set(approvalId, timer)
    })
    return { approvalId, result }
  }

  /** 人类审批入口。返回 false 表示该审批已结算或不存在。 */
  resolve(approvalId: string, decision: ApprovalDecision): boolean {
    return this.settle(approvalId, decision === 'approve' ? 'approved' : 'rejected')
  }

  list(): ApprovalRequest[] {
    return [...this.items.values()].filter((r) => r.status === 'pending')
  }

  get(approvalId: string): ApprovalRequest | undefined {
    return this.items.get(approvalId)
  }

  private settle(approvalId: string, status: ApprovalStatus): boolean {
    const req = this.items.get(approvalId)
    if (req === undefined || req.status !== 'pending') return false
    req.status = status
    const timer = this.timers.get(approvalId)
    if (timer !== undefined) {
      clearTimeout(timer)
      this.timers.delete(approvalId)
    }
    const waiter = this.waiters.get(approvalId)
    this.waiters.delete(approvalId)
    waiter?.(status)
    return true
  }
}
