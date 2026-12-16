// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AiPanel } from './AiPanel.js'
import type { AiActivity, PendingApproval } from '../../../app-main/src/ipc/contract.js'

afterEach(() => cleanup())

const approval = (id: string, command: string): PendingApproval => ({
  approvalId: id,
  sessionId: 's1',
  command,
  actor: { kind: 'ai', name: 'opencode' },
  reason: 'dangerous-command',
  expiresAt: 0,
})

const activity = (command: string): AiActivity => ({ sessionId: 's1', command, name: 'opencode', t: 0 })

describe('AiPanel（人机共视）', () => {
  it('危险命令显示确认卡，点「执行」回调 approve', () => {
    const onResolve = vi.fn()
    render(<AiPanel approvals={[approval('a1', 'reload')]} feed={[]} onResolve={onResolve} onClose={() => {}} />)
    expect(screen.getByText('reload')).toBeTruthy()
    fireEvent.click(screen.getByTestId('ai-approve-a1'))
    expect(onResolve).toHaveBeenCalledWith('a1', 'approve')
  })

  it('点「拒绝」回调 reject', () => {
    const onResolve = vi.fn()
    render(<AiPanel approvals={[approval('a2', 'erase flash:')]} feed={[]} onResolve={onResolve} onClose={() => {}} />)
    fireEvent.click(screen.getByTestId('ai-reject-a2'))
    expect(onResolve).toHaveBeenCalledWith('a2', 'reject')
  })

  it('AI 操作流逐条展示命令', () => {
    render(<AiPanel approvals={[]} feed={[activity('show version'), activity('display clock')]} onResolve={() => {}} onClose={() => {}} />)
    const items = screen.getAllByTestId('ai-feed-item')
    expect(items).toHaveLength(2)
    expect(items[0]?.textContent).toContain('show version')
  })

  it('没有审批时不显示确认区块', () => {
    render(<AiPanel approvals={[]} feed={[]} onResolve={() => {}} onClose={() => {}} />)
    expect(screen.queryByTestId('ai-approvals')).toBeNull()
  })
})
