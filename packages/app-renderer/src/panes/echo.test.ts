import { describe, expect, it } from 'vitest'
import { currentInputLine, reconcileLocalEcho } from './echo.js'

describe('本地回显对账（真机实测：? 会重画整行）', () => {
  it('设备没回显时保留本地输入', () => {
    expect(reconcileLocalEcho('rp2#', 'sh')).toBe('sh')
    expect(currentInputLine('rp2#', 'sh')).toBe('rp2#sh')
  })

  it('设备逐字符追平后清掉本地副本（不出现双字符）', () => {
    expect(reconcileLocalEcho('rp2#sh', 'sh')).toBe('')
    expect(currentInputLine('rp2#sh', '')).toBe('rp2#sh')
  })

  it('输入 ? 后设备重画整行且不含 ?：本地回显必须让位（不再显示 sho c?）', () => {
    // 用户输入了 "sho c?"，设备重画为 "rp2#sho c"
    expect(reconcileLocalEcho('rp2#sho c', 'sho c?')).toBe('')
    expect(currentInputLine('rp2#sho c', '')).toBe('rp2#sho c')
  })

  it('退格被设备擦除时不再显示被删字符（避免回显与输入不一致）', () => {
    // 用户输入 "abc"，设备擦掉一个字符后回 "ab"：本地不能还留着 "abc"
    expect(reconcileLocalEcho('rp2#ab', 'abc')).toBe('')
    expect(currentInputLine('rp2#ab', '')).toBe('rp2#ab')
  })

  it('设备清空当前行时本地回显作废', () => {
    expect(reconcileLocalEcho('', 'abc')).toBe('')
  })
})

describe('? 帮助输出不得污染输入区', () => {
  it('帮助列表行（以空格开头、多列）不当作提示符行', async () => {
    const { looksLikePromptLine } = await import('./LineTerminal.js')
    expect(looksLikePromptLine('  car-statistics  card  card-state  card-upgrade-order')).toBe(false)
    expect(looksLikePromptLine('rp2#sho isis adj')).toBe(true)
    expect(looksLikePromptLine('<HUAWEI>')).toBe(true)
    expect(looksLikePromptLine('')).toBe(true)
  })
})
