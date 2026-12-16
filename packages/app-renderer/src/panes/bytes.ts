/**
 * 送给 VT 解释器的字节预处理。
 *
 * 原则：**只在字节层做最小必要剔除，绝不改写文本语义**。
 *
 * 历史教训：曾在文本层"过滤控制字符"，先后三次引发回归
 * （吞掉 BEL → OSC 标题吞掉全部输出；吞掉 ESC → 颜色/清屏失效；
 * 误删字节 → 屏幕出现 5555/8888/pppp 之类残片）。
 * OSC、颜色、光标、清屏、宽字符全部由 xterm 解释，不归我们管。
 */
export function filterBytes(chunk: Uint8Array): Uint8Array | null {
  // 常见情况：无需过滤（绝大多数 chunk 是纯文本/ANSI）
  let needCopy = false
  for (let i = 0; i < chunk.length; i++) {
    const b = chunk[i] as number
    if (b === 0xff || b === 0x00) {
      needCopy = true
      break
    }
  }
  if (!needCopy) return chunk
  const out = new Uint8Array(chunk.length)
  let n = 0
  for (let i = 0; i < chunk.length; i++) {
    const b = chunk[i] as number
    // 0xff：IAC 残留（telnet 协商未剥离时会出现）；0x00：NUL 填充
    if (b === 0xff || b === 0x00) continue
    out[n++] = b
  }
  return n === 0 ? null : out.subarray(0, n)
}
