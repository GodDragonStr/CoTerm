import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TranscriptLine } from '@coterm/core/transcript/types'
import { redactLine } from './redact.js'
import { sessionDir } from './paths.js'

export interface SessionMeta {
  sessionId: string
  deviceId: string
  protocol: string
  host: string
  port: number
  user: string
  startedAt: number
  endedAt?: number
  closeReason?: string
  device?: { vendor?: string; model?: string; version?: string; profileId?: string }
  deviceClockSkewMs?: number
  /** 同一逻辑会话的续接关系：由 continuedFrom 对应的上一段重连而来。 */
  continuedFrom?: string
  /** 同一逻辑会话的根段 sessionId；多段在历史/回放中合并展示与衔接。 */
  rootSessionId?: string
  /** 从 0 开始的续接段序号。 */
  segmentIndex?: number
  counters: { bytesIn: number; lines: number; commands: number }
}

export interface RecorderOptions {
  baseDir: string
  meta: SessionMeta
  /** 是否对落盘文本脱敏（默认 true）。 */
  redact?: boolean
}

/**
 * 会话记录器（spec §8.1）：一份原始字节流 + 一份语义行，两者同源。
 *
 * 写入策略：追加写、串行排队（不阻塞终端），`flush()` 用于测试/关闭时等待落盘。
 * 崩溃一致性：`meta.json` 先写头、关闭时原子重写；没有 `endedAt` 即视为异常退出。
 */
export class SessionRecorder {
  readonly dir: string
  private readonly meta: SessionMeta
  private readonly redact: boolean
  private tail: Promise<void> = Promise.resolve()
  private bytesIn = 0
  private lineCount = 0
  private commandCount = 0
  private closed = false
  private started = false

  constructor(o: RecorderOptions) {
    this.meta = o.meta
    this.redact = o.redact ?? true
    this.dir = sessionDir(o.baseDir, o.meta.deviceId, o.meta.sessionId, o.meta.startedAt)
  }

  async start(): Promise<void> {
    if (this.started) return
    this.started = true
    await mkdir(this.dir, { recursive: true })
    const header = JSON.stringify({ version: 2, width: 80, height: 24, timestamp: Math.floor(this.meta.startedAt / 1000), title: this.meta.deviceId })
    await writeFile(join(this.dir, 'stream.cast'), `${header}\n`, 'utf8')
    await this.writeMeta()
  }

  /** 原始字节（asciicast v2 的 output 事件），保留"当时屏幕上到底出现什么"。 */
  appendChunk(chunk: Buffer, t: number): void {
    if (this.closed) return
    this.bytesIn += chunk.length
    const rel = Math.max(0, (t - this.meta.startedAt) / 1000)
    const payload = JSON.stringify(chunk.toString('utf8'))
    const line = `[${rel.toFixed(3)},"o",${payload}]\n`
    this.enqueue(() => appendFile(join(this.dir, 'stream.cast'), line, 'utf8'))
  }

  /** 语义行（已脱敏），供检索/分析/回放时的行号与时间戳。 */
  appendLines(lines: TranscriptLine[]): void {
    if (this.closed || lines.length === 0) return
    const rows = lines.map((line) => {
      this.lineCount += 1
      if (line.kind === 'command') this.commandCount += 1
      const text = this.redact ? redactLine(line.text) : line.text
      return JSON.stringify({ n: line.n, t: line.t, kind: line.kind, text, wrapped: line.wrapped, cmdId: line.cmdId, actor: line.actor })
    })
    const blob = `${rows.join('\n')}\n`
    this.enqueue(() => appendFile(join(this.dir, 'lines.jsonl'), blob, 'utf8'))
  }

  async close(reason: string): Promise<void> {
    if (this.closed) return
    this.closed = true
    await this.tail
    this.meta.endedAt = Date.now()
    this.meta.closeReason = reason
    this.meta.counters = { bytesIn: this.bytesIn, lines: this.lineCount, commands: this.commandCount }
    await this.writeMeta()
  }

  async flush(): Promise<void> {
    await this.tail
  }

  get counters(): { bytesIn: number; lines: number; commands: number } {
    return { bytesIn: this.bytesIn, lines: this.lineCount, commands: this.commandCount }
  }

  private enqueue(task: () => Promise<void>): void {
    this.tail = this.tail.then(task).catch(() => undefined)
  }

  private async writeMeta(): Promise<void> {
    const tmp = join(this.dir, 'meta.json.tmp')
    await writeFile(tmp, `${JSON.stringify(this.meta, null, 2)}\n`, 'utf8')
    await rename(tmp, join(this.dir, 'meta.json'))
  }
}

/** 读取一个会话的元数据（用于索引与历史列表）。 */
export async function readMeta(dir: string): Promise<SessionMeta | undefined> {
  try {
    const raw = await readFile(join(dir, 'meta.json'), 'utf8')
    return JSON.parse(raw) as SessionMeta
  } catch {
    return undefined
  }
}
