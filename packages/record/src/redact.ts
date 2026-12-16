/**
 * 落盘脱敏（spec §6.4）：设备配置里常见明文口令，历史会话不能变成密码泄露源。
 *
 * 只对"行内值"打码，保留键名，方便事后判断"这里原本有个密码"。
 */
const SECRET_KEYS = /(password|passwd|secret|community|pre-shared-key|private-key)/i

export function redactLine(text: string): string {
  if (!SECRET_KEYS.test(text)) return text
  const lower = text.toLowerCase()

  // 形如 `password cipher Xxx` / `snmp-server community public RO` / `enable secret 5 $1$...`
  const words = text.split(/(\s+)/)
  let keyIndex = -1
  for (let i = 0; i < words.length; i++) {
    if (SECRET_KEYS.test(words[i] ?? '')) {
      keyIndex = i
      break
    }
  }
  if (keyIndex < 0) return text

  // 跳过紧跟的修饰词（cipher/simple/irreversible/5/9 等），再遮住其后的第一个值
  const modifiers = new Set(['cipher', 'simple', 'irreversible', 'encrypted', 'plain', '5', '7', '8', '9'])
  let valueIndex = keyIndex + 1
  while (valueIndex < words.length) {
    const token = (words[valueIndex] ?? '').trim().toLowerCase()
    if (token === '') {
      valueIndex += 1
      continue
    }
    if (modifiers.has(token)) {
      valueIndex += 1
      continue
    }
    break
  }
  if (valueIndex >= words.length) return text
  if ((words[valueIndex] ?? '').trim() === '') return text

  const masked = [...words]
  masked[valueIndex] = '********'
  const result = masked.join('')
  // 有些设备把值写成 `key=value`
  return result === text && lower.includes('=') ? text.replace(/=(.*)$/, '=********') : result
}
