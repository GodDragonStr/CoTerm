import { createDecoder, type Charset } from './charset.js'
import type { TranscriptLine } from './types.js'

export interface SplitterOptions {
  /** 终端列宽，用于后续硬折行判定（Task 6）。 */
  cols: number
  charset: Charset
  startLine?: number
}

export interface LineSplitter {
  feed(chunk: Uint8Array, t: number): TranscriptLine[]
  flush(t: number): TranscriptLine[]
  /** 尚未成行的尾部内容（设备提示符常常不带换行，需要靠它判定）。 */
  pendingText(): string
  /** 丢弃当前尾部（提示符/分页标记这类"不进历史"的瞬时内容）。 */
  dropPending(): string
  /** 把当前尾部内容强行成行（仅用于需要留痕的场景）。 */
  flushPartial(t: number): TranscriptLine[]
}

const ESC = '\x1b'
// 未终止的转义序列不能无限增长，也不能把之后所有字节都当转义（会让整场会话"卡死"）
const ESC_MAX_LEN = 64

/**
 * 把字节流切成逻辑行（以换行符为界）。
 *
 * 处理规则（依据 ZTE 实测：CRLF 行尾、孤立 CR 覆盖、退格、无 ANSI 但需容忍 ANSI）：
 * - `\r\n` / `\n` 成行；空行也计数（报告与行号需要保真）
 * - 孤立 `\r` 表示回到行首重写（进度条），丢弃本行已累积内容
 * - `\b` 删除上一个可见字符
 * - ANSI 转义序列只进 raw，不进 text
 * - CR 与 LF 可能被 TCP 切到两个 chunk，必须跨 chunk 记住"刚收到 CR"
 */
/** 判断一段以 ESC 开头的序列是否已完整。 */
function isEscapeComplete(esc: string): boolean {
  const body = esc.slice(1)
  if (body.startsWith(']')) {
    // OSC：BEL 或 ST（ESC \\）终止
    return esc.endsWith('\x07') || esc.endsWith('\x1b\\')
  }
  if (body.startsWith('[')) return /^\[[0-9;?]*[ -/]*[@-~]$/.test(body)
  if (body.startsWith('(') || body.startsWith(')') || body.startsWith('*') || body.startsWith('+')) {
    return body.length >= 2
  }
  // 其余两字符转义（如 ESC = 、ESC > ）
  return body.length >= 1 && /[\x20-\x7e]/.test(body)
}

export function createLineSplitter(o: SplitterOptions): LineSplitter {
  const decoder = createDecoder(o.charset)
  let nextNo = o.startLine ?? 1
  let text = ''
  let raw = ''
  let esc = ''
  let crPending = false

  function reset(): void {
    text = ''
    raw = ''
    esc = ''
  }

  function emit(t: number, out: TranscriptLine[]): void {
    out.push({ n: nextNo++, t, text: text.replace(/\r/g, ''), raw: raw.replace(/\r/g, ''), wrapped: false, kind: 'output' })
    reset()
  }

  return {
    feed(chunk: Uint8Array, t: number): TranscriptLine[] {
      const out: TranscriptLine[] = []
      const decoded = decoder.write(chunk)

      for (let i = 0; i < decoded.length; i++) {
        const ch = decoded[i] as string

        if (crPending) {
          crPending = false
          if (ch === '\n') {
            emit(t, out)
            continue
          }
          if (ch === '\r') {
            // 连续 CR 幂等：设备把我们的 CR 回显一次、自己再发 CRLF，
            // 第二个 CR 不能当"行首重写"处理（否则会吃掉提示符再产出空行）
            crPending = true
            continue
          }
          // 孤立 CR 后跟普通字符：行首重写（进度条语义）
          reset()
        }

        if (esc !== '') {
          // 裸 ESC 直接遇到控制字符：丢掉 ESC，按控制字符正常处理
          if (esc === ESC && (ch === '\r' || ch === '\n')) {
            esc = ''
            raw += ch
            if (ch === '\n') emit(t, out)
            else crPending = true
            continue
          }
          esc += ch
          raw += ch
          if (isEscapeComplete(esc) || esc.length > ESC_MAX_LEN) {
            if (esc.length > ESC_MAX_LEN) text += esc
            esc = ''
          }
          continue
        }
        if (ch === ESC) {
          esc = ESC
          raw += ch
          continue
        }
        if (ch === '\r') {
          crPending = true
          continue
        }
        if (ch === '\n') {
          emit(t, out)
          continue
        }
        if (ch === '\b') {
          text = text.slice(0, -1)
          raw = raw.slice(0, -1)
          continue
        }
        text += ch
        raw += ch
      }
      return out
    },

    pendingText(): string {
      return text
    },

    dropPending(): string {
      const text = this.pendingText()
      reset()
      return text
    },

    flushPartial(t: number): TranscriptLine[] {
      const out: TranscriptLine[] = []
      emit(t, out)
      for (const line of out) line.inline = true
      return out
    },

    flush(t: number): TranscriptLine[] {
      const rest = decoder.end()
      const out: TranscriptLine[] = []
      for (const ch of rest) {
        if (ch === '\n') continue
        if (ch === '\r') continue
        text += ch
        raw += ch
      }
      if (crPending) {
        crPending = false
        reset()
        return out
      }
      emit(t, out)
      return out
    },
  }
}
