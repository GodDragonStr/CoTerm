import { describe, expect, it } from 'vitest'
import { backspace, deleteAtCursor, insertChar, moveCursor, moveTo } from './editor.js'

const s = (buf: string, cursor = buf.length) => ({ buf, cursor })

describe('输入行编辑器（路由器语义：只有退格擦左邻）', () => {
  it('末尾插入：直接发字符，不发多余退格', () => {
    const r = insertChar(s('sho'), 'w')
    expect(r.state).toEqual({ buf: 'show', cursor: 4 })
    expect(r.send).toBe('w')
  })

  it('中间插入：先擦右侧再重打（设备行与本地一致）', () => {
    const r = insertChar(s('shw', 2), 'o')
    expect(r.state.buf).toBe('show')
    expect(r.send).toBe('\x08o w'.replace(' ', '')) // 擦 1 个字符后重打 "ow"
    expect(r.send).toBe('\x08ow')
  })

  it('退格：光标在末尾只发一个 BS；在中间先擦右侧再补回尾部', () => {
    expect(backspace(s('sho')).send).toBe('\x08')
    const mid = backspace(s('shxo', 3))
    expect(mid.state.buf).toBe('sho')
    expect(mid.send).toBe('\x08\x08o')
  })

  it('Delete 删除光标处字符，不发光标移动序列', () => {
    const r = deleteAtCursor(s('shxo', 2))
    expect(r.state.buf).toBe('sho')
    expect(r.send).toBe('\x08\x08o')
  })

  it('左右键只移动光标，不产生任何要发送的字节', () => {
    const moved = moveCursor(s('show'), -2)
    expect(moved.cursor).toBe(2)
    expect(moved.buf).toBe('show')
    // 边界不越界
    expect(moveCursor(s('show'), -99).cursor).toBe(0)
    expect(moveCursor(s('show'), 99).cursor).toBe(4)
  })

  it('Home/End 只移动光标', () => {
    expect(moveTo(s('show', 2), 'home').cursor).toBe(0)
    expect(moveTo(s('show', 2), 'end').cursor).toBe(4)
  })
})
