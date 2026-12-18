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

  it('长任务活动展示状态、耗时、输出行数与最近输出，并可中断', () => {
    const onCancel = vi.fn()
    const item: AiActivity = {
      sessionId: 's1',
      cmdId: 'cmd-1',
      command: 'ping -c 100',
      name: 'opencode',
      status: 'running',
      elapsedMs: 2500,
      lineCount: 12,
      lastLine: '64 bytes from 1.1.1.1',
      t: 0,
    }
    render(<AiPanel approvals={[]} feed={[item]} onResolve={() => {}} onCancel={onCancel} onClose={() => {}} />)
    expect(screen.getByTestId('ai-feed-item').getAttribute('data-status')).toBe('running')
    expect(screen.getByTestId('ai-feed-status').textContent).toContain('执行中')
    expect(screen.getByTestId('ai-feed-elapsed').textContent).toContain('2.5s')
    expect(screen.getByTestId('ai-feed-lines').textContent).toContain('12 行')
    expect(screen.getByTestId('ai-feed-lastline').textContent).toContain('64 bytes from 1.1.1.1')
    fireEvent.click(screen.getByTestId('ai-cancel-command'))
    expect(onCancel).toHaveBeenCalledWith('s1', 'cmd-1')
  })

  it('已完成活动展示状态但不再显示中断按钮', () => {
    const done: AiActivity = { sessionId: 's1', cmdId: 'cmd-2', command: 'show version', status: 'ok', elapsedMs: 120, lineCount: 3, t: 0 }
    render(<AiPanel approvals={[]} feed={[done]} onResolve={() => {}} onCancel={() => {}} onClose={() => {}} />)
    expect(screen.getByTestId('ai-feed-status').textContent).toContain('完成')
    expect(screen.queryByTestId('ai-cancel-command')).toBeNull()
  })

  it('没有审批时不显示确认区块', () => {
    render(<AiPanel approvals={[]} feed={[]} onResolve={() => {}} onClose={() => {}} />)
    expect(screen.queryByTestId('ai-approvals')).toBeNull()
  })

  it('审批卡与命令活动展示 Agent 意图，缺省时显示回退描述', () => {
    const withIntent = approval('a3', 'reload')
    withIntent.actor.intent = '重启设备'
    render(
      <AiPanel
        approvals={[withIntent, approval('a4', 'erase flash:')]}
        feed={[
          { sessionId: 's1', command: 'show version', name: 'opencode', intent: '查看版本', status: 'ok', t: 0 },
          { sessionId: 's1', command: 'display clock', name: 'opencode', status: 'ok', t: 1 },
        ]}
        onResolve={() => {}}
        onClose={() => {}}
      />,
    )
    expect(screen.getByTestId('ai-approval-a3').textContent).toContain('重启设备')
    expect(screen.getByTestId('ai-approval-a4').textContent).toContain('执行危险命令')
    const items = screen.getAllByTestId('ai-feed-item')
    expect(items[0]?.textContent).toContain('意图')
    expect(items[0]?.textContent).toContain('查看版本')
    expect(items[0]?.textContent).toContain('show version')
    expect(items[1]?.textContent).toContain('执行终端命令')
  })

  it('非命令操作展示操作名与意图，不显示命令和中断按钮', () => {
    const operation: AiActivity = {
      kind: 'operation',
      sessionId: 's1',
      op: '打开会话',
      intent: '查看设备状态',
      name: 'opencode',
      status: 'ok',
      t: 0,
    }
    render(<AiPanel approvals={[]} feed={[operation]} onResolve={() => {}} onCancel={() => {}} onClose={() => {}} />)
    const item = screen.getByTestId('ai-feed-item')
    expect(item.getAttribute('data-kind')).toBe('operation')
    expect(item.textContent).toContain('查看设备状态')
    expect(screen.getByTestId('ai-feed-op').textContent).toContain('打开会话')
    expect(screen.getByTestId('ai-feed-status').textContent).toContain('已执行')
    expect(screen.queryByTestId('ai-cancel-command')).toBeNull()
  })
})
