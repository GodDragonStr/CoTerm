import { describe, expect, it, vi } from 'vitest'
import { ApprovalQueue } from './approval.js'

describe('ApprovalQueue', () => {
  it('批准后结算为 approved', async () => {
    const q = new ApprovalQueue()
    const { approvalId, result } = q.request({ sessionId: 's1', actor: { kind: 'ai', name: 'opencode' }, command: 'reload', reason: 'dangerous' })
    expect(q.list()).toHaveLength(1)
    expect(q.resolve(approvalId, 'approve')).toBe(true)
    await expect(result).resolves.toBe('approved')
    expect(q.list()).toHaveLength(0)
  })

  it('拒绝后结算为 rejected', async () => {
    const q = new ApprovalQueue()
    const { approvalId, result } = q.request({ sessionId: 's1', actor: { kind: 'ai' }, command: 'reload', reason: 'dangerous' })
    q.resolve(approvalId, 'reject')
    await expect(result).resolves.toBe('rejected')
  })

  it('重复结算只生效一次', async () => {
    const q = new ApprovalQueue()
    const { approvalId, result } = q.request({ sessionId: 's1', actor: { kind: 'ai' }, command: 'reload', reason: 'dangerous' })
    expect(q.resolve(approvalId, 'approve')).toBe(true)
    expect(q.resolve(approvalId, 'reject')).toBe(false)
    await expect(result).resolves.toBe('approved')
  })

  it('超时自动拒绝，绝不默认放行', async () => {
    const q = new ApprovalQueue()
    const { result } = q.request({ sessionId: 's1', actor: { kind: 'ai' }, command: 'reload', reason: 'dangerous', timeoutMs: 20 })
    await expect(result).resolves.toBe('expired')
  })

  it('入队回调携带完整请求', () => {
    const q = new ApprovalQueue({ now: () => 1000 })
    const onChange = vi.fn()
    const { approvalId } = q.request({ sessionId: 's1', actor: { kind: 'ai', name: 'a' }, command: 'reload in 5', reason: 'r', timeoutMs: 500 }, onChange)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange.mock.calls[0]?.[0]).toMatchObject({
      approvalId,
      sessionId: 's1',
      command: 'reload in 5',
      createdAt: 1000,
      expiresAt: 1500,
      status: 'pending',
    })
  })

  it('未知 id 结算返回 false', () => {
    const q = new ApprovalQueue()
    expect(q.resolve('nope', 'approve')).toBe(false)
  })
})
