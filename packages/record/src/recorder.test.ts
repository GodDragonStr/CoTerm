import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionRecorder } from './recorder.js'
import { FileSessionIndex } from './index.js'
import { redactLine } from './redact.js'
import type { TranscriptLine } from '@coterm/core/transcript/types'

const line = (n: number, text: string, kind: TranscriptLine['kind'] = 'output'): TranscriptLine => ({ n, t: 1_700_000_000_000 + n, text, raw: text, wrapped: false, kind })

let cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const c of cleanups) await c()
  cleanups = []
})

async function makeRecorder(baseDir?: string) {
  const base = baseDir ?? (await mkdtemp(join(tmpdir(), 'coterm-rec-')))
  const rec = new SessionRecorder({
    baseDir: base,
    meta: {
      sessionId: 'sess-1',
      deviceId: 'zte-rp2',
      protocol: 'telnet',
      host: '10.0.0.1',
      port: 23,
      user: 'who',
      startedAt: 1_700_000_000_000,
      counters: { bytesIn: 0, lines: 0, commands: 0 },
    },
  })
  await rec.start()
  return { base, rec }
}

describe('SessionRecorder', () => {
  it('写出 asciicast 头 + 原始流 + 语义行 + meta', async () => {
    const { rec } = await makeRecorder()
    rec.appendChunk(Buffer.from('rp2# show clock\r\n'), 1_700_000_000_100)
    rec.appendLines([line(1, 'rp2# show clock', 'command'), line(2, '16:34:28 UTC', 'output')])
    await rec.close('user')

    const cast = await readFile(join(rec.dir, 'stream.cast'), 'utf8')
    const [header, event] = cast.trim().split('\n')
    expect(JSON.parse(header as string)).toMatchObject({ version: 2 })
    expect(JSON.parse(event as string)[1]).toBe('o')

    const lines = (await readFile(join(rec.dir, 'lines.jsonl'), 'utf8')).trim().split('\n')
    expect(lines).toHaveLength(2)
    expect(JSON.parse(lines[0] as string)).toMatchObject({ n: 1, kind: 'command', text: 'rp2# show clock' })

    const meta = JSON.parse(await readFile(join(rec.dir, 'meta.json'), 'utf8'))
    expect(meta.closeReason).toBe('user')
    expect(meta.endedAt).toBeGreaterThan(0)
    expect(meta.counters).toMatchObject({ lines: 2, commands: 1 })
    expect(meta.counters.bytesIn).toBe(17)
  })

  it('落盘时对密码做脱敏，但保留键名', async () => {
    const { rec } = await makeRecorder()
    rec.appendLines([line(1, 'password cipher MyS3cret!'), line(2, 'snmp-server community public RO'), line(3, 'display clock')])
    await rec.close('user')
    const text = await readFile(join(rec.dir, 'lines.jsonl'), 'utf8')
    expect(text).not.toContain('MyS3cret!')
    expect(text).not.toContain('public')
    expect(text).toContain('password')
    expect(text).toContain('display clock')
  })

  it('未关闭的会话在索引里标记为 aborted（异常退出可识别）', async () => {
    const { base, rec } = await makeRecorder()
    rec.appendLines([line(1, 'rp2#')])
    await rec.flush()
    const index = new FileSessionIndex(base)
    const list = await index.list()
    expect(list).toHaveLength(1)
    expect(list[0]?.status).toBe('aborted')
  })

  it('索引按开始时间倒序，并可按设备过滤', async () => {
    const base = await mkdtemp(join(tmpdir(), 'coterm-rec-'))
    for (const [id, startedAt] of [
      ['s-old', 1_700_000_000_000],
      ['s-new', 1_700_000_900_000],
    ] as const) {
      const rec = new SessionRecorder({
        baseDir: base,
        meta: {
          sessionId: id,
          deviceId: 'zte-rp2',
          protocol: 'telnet',
          host: 'h',
          port: 23,
          user: 'u',
          startedAt,
          counters: { bytesIn: 0, lines: 0, commands: 0 },
        },
      })
      await rec.start()
      await rec.close('user')
    }
    const list = await new FileSessionIndex(base).list()
    expect(list.map((s) => s.sessionId)).toEqual(['s-new', 's-old'])
    expect(await new FileSessionIndex(base).list({ deviceId: 'other' })).toEqual([])
    // 目录名会脱敏（telnet://... → telnet___...），过滤仍要按原始 id 命中
    const withHost = new SessionRecorder({
      baseDir: base,
      meta: {
        sessionId: 's-host',
        deviceId: 'telnet://10.0.0.1:23',
        protocol: 'telnet',
        host: '10.0.0.1',
        port: 23,
        user: 'u',
        startedAt: 1_700_001_000_000,
        counters: { bytesIn: 0, lines: 0, commands: 0 },
      },
    })
    await withHost.start()
    await withHost.close('user')
    const hit = await new FileSessionIndex(base).list({ deviceId: 'telnet://10.0.0.1:23' })
    expect(hit.map((s) => s.sessionId)).toEqual(['s-host'])
  })
})

describe('redactLine', () => {
  it('遮住 password/secret/community 的值，保留修饰词', () => {
    expect(redactLine('password cipher Abc123')).toBe('password cipher ********')
    expect(redactLine('enable secret 5 $1$xyz')).toBe('enable secret 5 ********')
    expect(redactLine('snmp-server community public RO')).toBe('snmp-server community ******** RO')
  })
  it('普通行不动', () => {
    expect(redactLine('display clock')).toBe('display clock')
    expect(redactLine('rp2#')).toBe('rp2#')
  })
})

describe('回放读取', () => {
  it('读回语义行与原始流（损坏行被跳过，不影响整场）', async () => {
    const { rec } = await makeRecorder()
    rec.appendChunk(Buffer.from('rp2# show clock\r\n'), 1_700_000_000_100)
    rec.appendChunk(Buffer.from('16:34:28 UTC\r\n'), 1_700_000_000_300)
    rec.appendLines([line(1, 'rp2# show clock', 'command'), line(2, '16:34:28 UTC')])
    await rec.close('user')

    const { readSessionContent } = await import('./read.js')
    const content = await readSessionContent(rec.dir)
    expect(content?.meta.closeReason).toBe('user')
    expect(content?.lines.map((l) => l.text)).toEqual(['rp2# show clock', '16:34:28 UTC'])
    expect(content?.cast.map((e) => e.data).join('')).toContain('show clock')
    expect(content?.cast[0]?.t).toBeCloseTo(0.1, 2)
  })

  it('AI 操作者 actor 落盘并可读回', async () => {
    const { rec } = await makeRecorder()
    const aiLine: TranscriptLine = { ...line(1, 'rp2# show version', 'command'), actor: { kind: 'ai', name: 'opencode' } }
    rec.appendLines([aiLine, line(2, 'version 1.0')])
    await rec.close('user')

    const { readSessionContent } = await import('./read.js')
    const content = await readSessionContent(rec.dir)
    expect(content?.lines[0]?.actor).toEqual({ kind: 'ai', name: 'opencode' })
    expect(content?.lines[1]?.actor).toBeUndefined()
  })
})
