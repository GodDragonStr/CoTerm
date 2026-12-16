/**
 * 输入行编辑器（本地）。
 *
 * 为什么需要：路由器终端只支持"退格删除左邻字符"，没有光标定位能力。
 * 用户在本地按 ←/→ 时**不能**把 CSI 序列发给设备（会变成乱码/重复字符），
 * 而应只移动本地光标；真正提交修改时，用"退格擦掉光标右侧 + 重打"的方式让设备行与本地一致。
 */
export interface EditState {
  buf: string
  cursor: number
}

export function emptyEdit(): EditState {
  return { buf: '', cursor: 0 }
}

export function insertChar(state: EditState, ch: string): { state: EditState; send: string } {
  const { buf, cursor } = state
  const next = `${buf.slice(0, cursor)}${ch}${buf.slice(cursor)}`
  const tailLen = buf.length - cursor
  // 光标在末尾：直接发字符；在中间：先退格擦掉右侧，再重打新字符+右尾
  const send = tailLen === 0 ? ch : `${'\x08'.repeat(tailLen)}${ch}${buf.slice(cursor)}`
  return { state: { buf: next, cursor: cursor + ch.length }, send }
}

export function backspace(state: EditState): { state: EditState; send: string } {
  const { buf, cursor } = state
  if (cursor === 0) return { state, send: '' }
  const next = `${buf.slice(0, cursor - 1)}${buf.slice(cursor)}`
  const tailLen = buf.length - cursor
  const send = tailLen === 0 ? '\x08' : `\x08${'\x08'.repeat(tailLen)}${buf.slice(cursor)}`
  return { state: { buf: next, cursor: cursor - 1 }, send }
}

/** Delete 键：删除光标处的字符（等价于"右移一位再退格"的效果）。 */
export function deleteAtCursor(state: EditState): { state: EditState; send: string } {
  const { buf, cursor } = state
  if (cursor >= buf.length) return { state, send: '' }
  const next = `${buf.slice(0, cursor)}${buf.slice(cursor + 1)}`
  const tailLen = buf.length - cursor
  const send = `${'\x08'.repeat(tailLen)}${buf.slice(cursor + 1)}`
  return { state: { buf: next, cursor }, send }
}

export function moveCursor(state: EditState, delta: number): EditState {
  const cursor = Math.max(0, Math.min(state.buf.length, state.cursor + delta))
  return { buf: state.buf, cursor }
}

export function moveTo(state: EditState, where: 'home' | 'end'): EditState {
  return { buf: state.buf, cursor: where === 'home' ? 0 : state.buf.length }
}
