/** 转录层共享类型（spec §6.1）。所有派生数据（行号、时间戳、高亮、报告）都以它为准。 */

export type Protocol = 'ssh' | 'telnet' | 'serial'

export type TransportState = 'connecting' | 'authenticating' | 'ready' | 'closing' | 'closed' | 'error'

export type LineKind = 'banner' | 'prompt' | 'command' | 'output' | 'error' | 'system'

export interface CotermError {
  code: string
  message: string
  cause?: unknown
}

export interface HighlightStyle {
  fg?: string
  bg?: string
  bold?: boolean
  underline?: boolean
}

export interface HighlightSpan {
  start: number
  end: number
  style: HighlightStyle
}

/** 操作者：人类手工输入，或 AI/Agent 下发。缺省视为人类。 */
export interface Actor {
  kind: 'human' | 'ai'
  /** AI 接入时由 Agent 自报的名称（如 'opencode'）。 */
  name?: string
  /** AI 本次操作意图，供人机共视展示；应简短精炼。 */
  intent?: string
}

export interface TranscriptLine {
  /** 逻辑行号，从 1 开始，永不重排。 */
  n: number
  /** 本地到达时间戳（ms）。 */
  t: number
  /** 已解码、已剥离 ANSI 的纯文本。 */
  text: string
  /** 含 ANSI 的原始内容，用于回放与取证。 */
  raw: string
  /** 是否由设备列宽硬折行产生。 */
  wrapped: boolean
  kind: LineKind
  /** 该行由"没有换行的尾部"强行成行（提示符），界面应把后续输入接在同一行。 */
  inline?: boolean
  cmdId?: string
  spans?: HighlightSpan[]
  /** 该行/命令的操作者；缺省为人类。 */
  actor?: Actor
}
