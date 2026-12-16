import iconv from 'iconv-lite'

/** 会话字符集。设备不一定吐 UTF-8，老设备常见 GBK。 */
export type Charset = 'utf-8' | 'gbk' | 'big5'

export interface Decoder {
  /** 只返回完整字符；残缺的多字节序列留在内部，等下一个 chunk。 */
  write(chunk: Uint8Array): string
  /** 冲掉残留字节（不完整的字符以 U+FFFD 形式出现）。 */
  end(): string
  /** 当前滞留的字节数；为 0 才允许安全切行。 */
  pendingBytes(): number
}

const ALIAS: Record<Charset, string> = {
  'utf-8': 'utf8',
  gbk: 'gbk',
  big5: 'big5',
}

/**
 * 增量解码器。TCP 会把一个多字节字符切成两个 chunk（spec Review Focus 2），
 * 因此绝不能对单个 chunk 直接做一次性 decode：先按字符边界切出"完整前缀"，
 * 剩下不足一个字符的尾字节留到下一次。
 */
export function createDecoder(charset: Charset): Decoder {
  let carry = Buffer.alloc(0)

  return {
    write(chunk: Uint8Array): string {
      const buf = carry.length === 0 ? Buffer.from(chunk) : Buffer.concat([carry, Buffer.from(chunk)])
      const tail = incompleteTailBytes(buf, charset)
      const complete = tail === 0 ? buf : buf.subarray(0, buf.length - tail)
      carry = tail === 0 ? Buffer.alloc(0) : buf.subarray(buf.length - tail)
      return complete.length === 0 ? '' : iconv.decode(complete, ALIAS[charset])
    },
    end(): string {
      const rest = carry
      carry = Buffer.alloc(0)
      return rest.length === 0 ? '' : iconv.decode(rest, ALIAS[charset])
    },
    pendingBytes(): number {
      return carry.length
    },
  }
}

/** 缓冲区末尾"不足一个完整字符"的字节数（0 表示正好停在边界上）。 */
export function incompleteTailBytes(buf: Buffer, charset: Charset): number {
  const len = buf.length
  if (len === 0) return 0
  if (charset !== 'utf-8') {
    // GBK / Big5 都是双字节字符集：从头按"首字节 0x81–0xFE 占两个字节"推进，
    // 走到末尾仍缺尾字节的那一个就是待补的半个字符。
    let i = 0
    while (i < len) {
      const b = buf[i] as number
      if (b >= 0x81 && b <= 0xfe) {
        if (i + 1 >= len) return len - i
        i += 2
      } else {
        i += 1
      }
    }
    return 0
  }
  // UTF-8：从尾部回看最多 3 个字节，找到最近的字符首字节并比对其长度。
  for (let i = len - 1; i >= Math.max(0, len - 4); i--) {
    const b = buf[i] as number
    if ((b & 0xc0) === 0x80) continue
    const need = b < 0x80 ? 1 : (b & 0xe0) === 0xc0 ? 2 : (b & 0xf0) === 0xe0 ? 3 : (b & 0xf8) === 0xf0 ? 4 : 1
    const have = len - i
    return have < need ? have : 0
  }
  return 0
}
