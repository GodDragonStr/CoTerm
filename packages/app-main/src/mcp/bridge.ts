import type { Actor, TranscriptLine } from '@coterm/core/transcript/types'
import type { ConnectRequest } from '../ipc/contract.js'

export interface AgentSessionInfo {
  sessionId: string
  profileId: string
}

export interface AgentDeviceInfo {
  id: string
  name: string
  group: string
  protocol: string
  host: string
  port: number
  user: string
}

export interface AgentOpenSessionResult {
  sessionId: string
  profileId: string
  title: string
  deviceId: string
  protocol: 'telnet' | 'ssh' | 'serial' | 'local'
  host: string
  port: number
  user: string
}

export type AgentCommandOutcome =
  | { status: 'ok' | 'timeout'; cmdId: string; command: string; output: string }
  | { status: 'pending_approval'; approvalId: string; command: string }

export interface ApprovalInfo {
  approvalId: string
  sessionId: string
  command: string
  actor: Actor
  reason: string
  expiresAt: number
}

/**
 * MCP/Agent 面向的能力面（在 IPC handlers 内实现，持有活动会话）。
 *
 * 与渲染层用的 `CotermApi` 分开：Agent 只需要终端操作与可观测，不需要 UI 专属能力。
 * 所有写入仍经 `DeviceSession`→`CommandExecutor`，审计与事件流不漏记。
 */
export interface AgentBridge {
  listSessions(): Promise<AgentSessionInfo[]>
  listDevices(): Promise<AgentDeviceInfo[]>
  openSession(selector: { name?: string; id?: string }, actor: Actor, continuedFrom?: string): Promise<AgentOpenSessionResult>
  connect(req: ConnectRequest, actor: Actor): Promise<{ sessionId: string; profileId: string }>
  sendCommand(sessionId: string, command: string, actor: Actor, timeoutMs?: number): Promise<AgentCommandOutcome>
  readLines(sessionId: string, sinceN?: number): Promise<TranscriptLine[]>
  resize(sessionId: string, cols: number, rows: number): Promise<void>
  disconnect(sessionId: string): Promise<void>
  resolveApproval(approvalId: string, decision: 'approve' | 'reject'): boolean
  listApprovals(): ApprovalInfo[]
}
