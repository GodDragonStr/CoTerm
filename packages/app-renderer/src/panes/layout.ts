/** 字符显示宽度：CJK/全角按 2 列算（与终端渲染一致，避免折行算错）。 */
export function charWidth(ch: string): number {
  const code = ch.codePointAt(0) ?? 0
  if (code === 0) return 0
  if (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6)
  ) {
    return 2
  }
  return 1
}

export function displayWidth(text: string): number {
  let width = 0
  for (const ch of text) width += charWidth(ch)
  return width
}

/** 一行在给定终端宽度下占几个屏幕行（至少 1）。 */
export function rowsForLine(text: string, cols: number): number {
  if (cols <= 0) return 1
  return Math.max(1, Math.ceil(displayWidth(text) / cols))
}
