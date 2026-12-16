import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { applyWrapLookahead, classifyLine } from './classify.js'
import { createLineSplitter } from './splitter.js'
import type { TranscriptLine } from './types.js'
import { zteZxr10 } from '../device/profiles/zte-zxr10.js'

const RAW = readFileSync(new URL('../../../test-fixtures/fixtures/zte/raw.bin', import.meta.url))

describe('wrapped 判定', () => {
  it('设备 80 列硬折行被标记', () => {
    const s = createLineSplitter({ cols: 80, charset: 'utf-8', startLine: 1 })
    const lines = s.feed(RAW, 1)
    applyWrapLookahead(lines, 80)
    const wrapped = lines.filter((l) => l.wrapped)
    expect(wrapped.length).toBeGreaterThan(0)
    expect(wrapped[0]?.text.length).toBe(80)
  })
  it('恰好 80 列但下一行是提示符时不标记', () => {
    const lines: TranscriptLine[] = [
      { n: 1, t: 0, text: 'a'.repeat(80), raw: '', wrapped: false, kind: 'output' },
      { n: 2, t: 0, text: 'rp2#', raw: '', wrapped: false, kind: 'prompt' },
    ]
    applyWrapLookahead(lines, 80)
    expect(lines[0]?.wrapped).toBe(false)
  })
})

describe('行类型', () => {
  it('提示符', () => {
    expect(classifyLine({ text: 'rp2#', isFirstLine: false, profile: zteZxr10 })).toBe('prompt')
  })
  it('命令回显', () => {
    expect(classifyLine({ text: 'show version', isFirstLine: false, pendingCommand: 'show version', profile: zteZxr10 })).toBe('command')
  })
  it('错误行', () => {
    expect(
      classifyLine({ text: "%Error 140303: Invalid input detected at '^' marker.", isFirstLine: false, profile: zteZxr10 }),
    ).toBe('error')
  })
  it('登录前为 banner', () => {
    expect(classifyLine({ text: 'Welcome to ZXR10', isFirstLine: true, profile: zteZxr10 })).toBe('banner')
  })
  it('首行就是提示符时判 prompt 而非 banner（无 banner 的设备）', () => {
    expect(classifyLine({ text: 'rp2#', isFirstLine: true, profile: zteZxr10 })).toBe('prompt')
  })
  it('无 pending 命令时的设备日志归为 system（不属于任何命令）', () => {
    expect(classifyLine({ text: '%LINK-3-UPDOWN: Gi0/1 down', isFirstLine: false, profile: zteZxr10 })).toBe('system')
  })
})

describe('异步告警（真机实测）', () => {
  it('ZTE 告警行归类为 system，不归属命令', async () => {
    const { classifyLine } = await import('./classify.js')
    const lines = [
      'An alarm 400192 ID 1786 level 3 occurred at 09:49:22 11-18-2026 sent by rp3 MPU-0/20/0',
      '%BOARD% CPU utilization ratio threshold crossed!   <1631-description>',
      '%LINK-3-UPDOWN: Gi0/1 down',
    ]
    for (const text of lines) {
      expect(classifyLine({ text, isFirstLine: false, pendingCommand: 'show clock', profile: zteZxr10 })).toBe('system')
    }
  })
  it('普通输出不受影响', async () => {
    const { classifyLine } = await import('./classify.js')
    expect(classifyLine({ text: '0000.0000.1001  xgei-0/2/0/1   UP', isFirstLine: false, profile: zteZxr10 })).toBe('output')
  })
})
