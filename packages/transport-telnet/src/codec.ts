export const IAC = 255
export const DONT = 254
export const DO = 253
export const WONT = 252
export const WILL = 251
export const SB = 250
export const SE = 240

export interface Negotiation {
  verb: number
  option: number
}

export interface Subnegotiation {
  option: number
  payload: Buffer
}

export interface TelnetParseResult {
  /** 剥离 IAC 之后的净数据。 */
  data: Buffer
  negotiations: Negotiation[]
  subnegotiations: Subnegotiation[]
  /** 尾部未完成的协商/子协商字节，需与下一个 chunk 拼接后再解析。 */
  pending: Buffer
}

type State = 'data' | 'iac' | 'option' | 'sb-option' | 'sb-data' | 'sb-iac'

/**
 * telnet 协议编码解析（IAC 转义、选项协商、子协商）。
 *
 * 实测背景：ZTE ZXR10 全程不发一个 0xff，因此"什么都不协商"必须是正常路径；
 * 但同一套代码要能处理华为/Cisco 可能发起的协商，所以仍要实现完整状态机，
 * 且必须跨 chunk 携带未完成状态（TCP 会把 IAC 和选项字节切开）。
 */
export function parseTelnet(input: Buffer): TelnetParseResult {
  const data: number[] = []
  const negotiations: Negotiation[] = []
  const subnegotiations: Subnegotiation[] = []

  let state: State = 'data'
  let pendingStart = -1
  let pendingVerb = 0
  let sbOption = 0
  let sbPayload: number[] = []

  for (let i = 0; i < input.length; i++) {
    const b = input[i] as number

    switch (state) {
      case 'data':
        if (b === IAC) {
          state = 'iac'
          pendingStart = i
        } else data.push(b)
        break

      case 'iac':
        if (b === IAC) {
          data.push(IAC)
          state = 'data'
          pendingStart = -1
        } else if (b === WILL || b === WONT || b === DO || b === DONT) {
          pendingVerb = b
          state = 'option'
        } else if (b === SB) {
          state = 'sb-option'
        } else {
          // NOP/GA 等两字节命令：吞掉，回到数据态
          state = 'data'
          pendingStart = -1
        }
        break

      case 'option':
        negotiations.push({ verb: pendingVerb, option: b })
        state = 'data'
        pendingStart = -1
        break

      case 'sb-option':
        sbOption = b
        sbPayload = []
        state = 'sb-data'
        break

      case 'sb-data':
        if (b === IAC) state = 'sb-iac'
        else sbPayload.push(b)
        break

      case 'sb-iac':
        if (b === SE) {
          subnegotiations.push({ option: sbOption, payload: Buffer.from(sbPayload) })
          state = 'data'
          pendingStart = -1
        } else if (b === IAC) {
          sbPayload.push(IAC)
          state = 'sb-data'
        } else {
          sbPayload.push(IAC, b)
          state = 'sb-data'
        }
        break
    }
  }

  const pending = state === 'data' ? Buffer.alloc(0) : input.subarray(pendingStart < 0 ? input.length : pendingStart)

  return { data: Buffer.from(data), negotiations, subnegotiations, pending }
}

/** 对收到的协商给出应答：客户端不启用任何选项（设备服务端回显）。 */
export function replyTo(negotiations: Negotiation[]): Buffer {
  const out: number[] = []
  for (const { verb, option } of negotiations) {
    if (verb === WILL) out.push(IAC, DONT, option)
    else if (verb === DO) out.push(IAC, WONT, option)
    // WONT / DONT 无需回应
  }
  return Buffer.from(out)
}
