import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { readMeta, type SessionMeta } from './recorder.js'

export * from './recorder.js'
export * from './redact.js'
export * from './paths.js'
export * from './export.js'
export * from './read.js'

export interface SessionSummary extends SessionMeta {
  dir: string
  status: 'closed' | 'aborted'
}

/**
 * 历史会话索引（spec §8.2）。首版用"扫目录"实现：会话数量级是几千，够用且零原生依赖；
 * SQLite 版本留到需要全文检索时再上（接口不变）。
 */
export class FileSessionIndex {
  constructor(private readonly baseDir: string) {}

  async list(filter: { deviceId?: string } = {}): Promise<SessionSummary[]> {
    const root = join(this.baseDir, 'sessions')
    const out: SessionSummary[] = []
    let devices: string[]
    try {
      devices = await readdir(root)
    } catch {
      return out
    }
    for (const device of devices) {
      let sessions: string[]
      try {
        sessions = await readdir(join(root, device))
      } catch {
        continue
      }
      for (const dirName of sessions) {
        const dir = join(root, device, dirName)
        const meta = await readMeta(dir)
        if (meta === undefined) continue
        // 目录名是脱敏过的，过滤必须用 meta 里的原始 deviceId
        if (filter.deviceId !== undefined && meta.deviceId !== filter.deviceId) continue
        out.push({ ...meta, dir, status: meta.endedAt === undefined ? 'aborted' : 'closed' })
      }
    }
    return out.sort((a, b) => b.startedAt - a.startedAt)
  }

  /** 按 sessionId 找到会话目录。 */
  async find(sessionId: string): Promise<SessionSummary | undefined> {
    const all = await this.list()
    return all.find((s) => s.sessionId === sessionId)
  }

  /** 删除一条会话记录（UI 上的"删"入口；永久存储也要给用户退出权）。 */
  async delete(sessionId: string): Promise<boolean> {
    const summary = await this.find(sessionId)
    if (summary === undefined) return false
    await rm(summary.dir, { recursive: true, force: true })
    return true
  }
}
