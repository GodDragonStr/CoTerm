import iconv from 'iconv-lite'
import { incompleteTailBytes, type Charset } from './charset.js'

const ALIAS: Record<Charset, string> = {
  'utf-8': 'utf8',
  gbk: 'gbk',
  big5: 'big5',
}

export interface ByteTranscoder {
  /** 喂入设备原始字节，返回可直接交给 xterm 的 UTF-8 字节（不完整的尾字节留待下次）。 */
  feed(chunk: Uint8Array): Uint8Array
  /** 冲掉残留的半字符（以替换符收尾）。 */
  flush(): Uint8Array
}

/**
 * 设备字符集 → UTF-8 的**字节级增量转码器**（spec M-BASE-1）。
 *
 * 设计要点（守住既有不变量）：
 * - `utf-8` 走**恒等透传**，完全保持"屏幕 = 设备字节流"的现状，零改动、零回归；
 * - 非 utf-8（gbk/big5）才启用转码：TCP 会把一个双字节字符切到两个 chunk，
 *   因此必须跨 chunk 保留半字符（复用 `incompleteTailBytes` 的边界判定）。
 * - 只做"编码转换"，不做任何内容过滤/改写；解码后再以 UTF-8 字节交给 xterm。
 */
export function createByteTranscoder(charset: Charset): ByteTranscoder {
  if (charset === 'utf-8') {
    return {
      feed: (chunk) => chunk,
      flush: () => new Uint8Array(0),
    }
  }

  let carry = Buffer.alloc(0)
  return {
    feed(chunk: Uint8Array): Uint8Array {
      const buf = carry.length === 0 ? Buffer.from(chunk) : Buffer.concat([carry, Buffer.from(chunk)])
      const tail = incompleteTailBytes(buf, charset)
      const complete = tail === 0 ? buf : buf.subarray(0, buf.length - tail)
      carry = tail === 0 ? Buffer.alloc(0) : buf.subarray(buf.length - tail)
      if (complete.length === 0) return new Uint8Array(0)
      return Buffer.from(iconv.decode(complete, ALIAS[charset]), 'utf8')
    },
    flush(): Uint8Array {
      const rest = carry
      carry = Buffer.alloc(0)
      if (rest.length === 0) return new Uint8Array(0)
      return Buffer.from(iconv.decode(rest, ALIAS[charset]), 'utf8')
    },
  }
}
