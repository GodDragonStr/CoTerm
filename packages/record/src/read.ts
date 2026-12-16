import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TranscriptLine } from '@coterm/core/transcript/types'
import { readMeta, type SessionMeta } from './recorder.js'

export interface CastEvent {
  /** 相对会话开始的秒数。 */
  t: number
  data: string
}

export interface SessionContent {
  meta: SessionMeta
  lines: TranscriptLine[]
  cast: CastEvent[]
}

/** 读回一个会话的语义行与原始流（回放用；原始流保证颜色/控制序列不丢）。 */
export async function readSessionContent(dir: string): Promise<SessionContent | undefined> {
  const meta = await readMeta(dir)
  if (meta === undefined) return undefined

  const lines = await readLines(join(dir, 'lines.jsonl'))
  const cast = await readCast(join(dir, 'stream.cast'))
  return { meta, lines, cast }
}

export async function readLines(path: string): Promise<TranscriptLine[]> {
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch {
    return []
  }
  const out: TranscriptLine[] = []
  for (const row of raw.split('\n')) {
    if (row.trim() === '') continue
    try {
      const parsed = JSON.parse(row) as Partial<TranscriptLine>
      if (typeof parsed.n !== 'number' || typeof parsed.text !== 'string') continue
      out.push({
        n: parsed.n,
        t: typeof parsed.t === 'number' ? parsed.t : 0,
        text: parsed.text,
        raw: parsed.text,
        wrapped: parsed.wrapped === true,
        kind: (parsed.kind as TranscriptLine['kind']) ?? 'output',
        ...(typeof parsed.cmdId === 'string' ? { cmdId: parsed.cmdId } : {}),
        ...(parsed.actor !== undefined && (parsed.actor.kind === 'human' || parsed.actor.kind === 'ai') ? { actor: parsed.actor } : {}),
      })
    } catch {
      // 单行损坏不应让整场会话打不开
      continue
    }
  }
  return out
}

export async function readCast(path: string): Promise<CastEvent[]> {
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch {
    return []
  }
  const out: CastEvent[] = []
  const rows = raw.split('\n').filter((r) => r.trim() !== '')
  for (let i = 0; i < rows.length; i++) {
    try {
      const parsed = JSON.parse(rows[i] as string) as unknown
      if (!Array.isArray(parsed)) continue
      const [t, kind, data] = parsed as [number, string, string]
      if (kind !== 'o' || typeof data !== 'string') continue
      out.push({ t: typeof t === 'number' ? t : 0, data })
    } catch {
      continue
    }
  }
  return out
}
