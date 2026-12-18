import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export type Protocol = 'telnet' | 'ssh' | 'serial' | 'local' | 'ftp'

export interface SessionOptions {
  backspace: 'bs' | 'del'
  sendArrows: boolean
  trustHostKey: boolean
  allowLegacy: boolean
  /** 会话字符集：默认 utf-8；老设备中文可设 gbk/big5。 */
  charset: 'utf-8' | 'gbk' | 'big5'
  /** SSH 私钥文件路径（不落私钥内容；口令每次连接输入、不持久化）。 */
  privateKeyPath?: string
  /** SSH 会话是否启用 SFTP 文件面板（默认启用）。 */
  sftp?: boolean
  /** SFTP 面板默认打开的远端目录（空=登录目录）。 */
  sftpDir?: string
  /** FTP：是否使用 FTPS（显式 TLS）。 */
  secure?: boolean
  /** 本地终端：指定 shell 可执行文件（空=自动选择）。 */
  localShell?: string
  /** 本地终端：启动工作目录（空=用户主目录）。 */
  localCwd?: string
}

export interface Session {
  id: string
  name: string
  group: string
  protocol: Protocol
  host: string
  port: number
  user: string
  /** 不透明密文（enc:v1: / plain:v1:）；未勾选记住密码时不存在。 */
  password?: string
  rememberPassword: boolean
  options: SessionOptions
  createdAt: number
  updatedAt: number
  lastConnectedAt?: number
  connectCount: number
  /** 分组内展示顺序（用户拖拽排序；越小越靠前）。 */
  order?: number
}

export type SessionInput = Omit<Session, 'id' | 'createdAt' | 'updatedAt' | 'connectCount'> & {
  id?: string
  /** 明文密码：由 store 负责加密；空串表示"不修改已保存密码"，null 表示"清除"。 */
  plainPassword?: string | null
}

export interface SecretCodec {
  encrypt(plain: string): string
  decrypt(blob: string): string
  /** 是否真正加密（false 时界面必须明确告警"明文保存"）。 */
  secure: boolean
}

/** 无 Electron 环境（单测/纯 Node）时的退路：base64 编码并标注为明文。 */
export const plainCodec: SecretCodec = {
  encrypt: (plain) => `plain:v1:${Buffer.from(plain, 'utf8').toString('base64')}`,
  decrypt: (blob) => {
    if (blob.startsWith('plain:v1:')) return Buffer.from(blob.slice('plain:v1:'.length), 'base64').toString('utf8')
    throw new Error('unsupported secret format')
  },
  secure: false,
}

export interface ValidationResult {
  errors: Record<string, string>
  warnings: string[]
}

const DEFAULT_OPTIONS: SessionOptions = { backspace: 'bs', sendArrows: true, trustHostKey: false, allowLegacy: false, charset: 'utf-8', sftp: true }

/** 保存前的统一校验：错误阻止保存，警告只提示。 */
export function validateSession(s: Pick<Session, 'name' | 'host' | 'port' | 'user' | 'protocol'>): ValidationResult {
  const errors: Record<string, string> = {}
  const warnings: string[] = []
  const serial = s.protocol === 'serial'
  if (s.protocol === 'local') return { errors, warnings }
  if (s.host.trim() === '') errors[serial ? 'serialPath' : 'host'] = serial ? '串口设备路径不能为空' : '主机不能为空'
  if (serial) {
    if (!Number.isInteger(s.port) || s.port <= 0) errors['port'] = '波特率必须是正整数（如 9600/115200）'
  } else {
    if (!Number.isInteger(s.port) || s.port < 1 || s.port > 65535) errors['port'] = '端口必须是 1–65535 的整数'
    if (s.user.trim() === '') errors['user'] = '用户名不能为空'
  }
  if (s.protocol === 'ssh' && (s.port === 23 || s.port === 31018 || s.port === 2323)) {
    warnings.push(`${s.port} 端口通常是 telnet，选 ssh 很可能连不上`)
  }
  if (s.protocol === 'telnet' && s.port === 22) {
    warnings.push('22 端口通常是 ssh，选 telnet 很可能连不上')
  }
  return { errors, warnings }
}

interface SessionFileV2 {
  version: 2
  sessions: Session[]
}

interface SessionFileV1 {
  version: 1
  devices: Array<{
    id: string
    name: string
    group: string
    protocol: Protocol
    host: string
    port: number
    user: string
    backspace?: 'bs' | 'del'
    sendArrows?: boolean
    trustHostKey?: boolean
    allowLegacyAlgorithms?: boolean
    charset?: 'utf-8' | 'gbk' | 'big5'
    privateKeyPath?: string
    lastConnectedAt?: number
    connectCount?: number
  }>
}

/**
 * 会话库 v2：id 稳定（uuid），密码加密保存，v1 自动迁移。
 *
 * 旧实现的 id 由 `protocol://host:port` 拼接，改端口后身份与参数不一致，
 * 导致"改了还是连旧地址"——这里从根上消除：id 只在创建时生成。
 */
export class SessionStore {
  constructor(
    private readonly file: string,
    private readonly codec: SecretCodec = plainCodec,
  ) {}

  get path(): string {
    return this.file
  }

  private async readRaw(): Promise<SessionFileV2 | SessionFileV1> {
    try {
      const raw = await readFile(this.file, 'utf8')
      const parsed = JSON.parse(raw) as SessionFileV2 | SessionFileV1
      if (parsed.version === 2 && Array.isArray((parsed as SessionFileV2).sessions)) return parsed
      if (parsed.version === 1 && Array.isArray((parsed as SessionFileV1).devices)) return parsed
    } catch {
      // 文件不存在/损坏：按空库处理（损坏时保留原文件另存，避免静默丢数据）
      try {
        await rename(this.file, `${this.file}.corrupt-${Date.now()}`)
      } catch {
        // ignore
      }
    }
    return { version: 2, sessions: [] }
  }

  private async write(data: SessionFileV2): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    await rename(tmp, this.file)
  }

  private static migrateV1(v1: SessionFileV1): Session {
    const now = Date.now()
    return {
      id: randomUUID(),
      name: v1.name === '' ? v1.host : v1.name,
      group: v1.group === '' ? '未分组' : v1.group,
      protocol: v1.protocol,
      host: v1.host,
      port: v1.port,
      user: v1.user,
      rememberPassword: false,
      options: {
        backspace: v1.backspace ?? 'bs',
        sendArrows: v1.sendArrows ?? true,
        trustHostKey: v1.trustHostKey ?? false,
        allowLegacy: v1.allowLegacyAlgorithms ?? false,
        charset: v1.charset ?? 'utf-8',
      },
      createdAt: now,
      updatedAt: now,
      connectCount: v1.connectCount ?? 0,
      order: now,
      ...(v1.lastConnectedAt === undefined ? {} : { lastConnectedAt: v1.lastConnectedAt }),
    }
  }

  async list(): Promise<Session[]> {
    const raw = await this.readRaw()
    if (raw.version === 1) {
      const sessions = raw.devices.map((d) => SessionStore.migrateV1(d))
      await this.write({ version: 2, sessions })
      return sessions
    }
    return raw.sessions
      // 旧数据缺字段（如 charset）时用默认值补齐，避免运行期 undefined
      .map((s) => ({ ...s, options: { ...DEFAULT_OPTIONS, ...s.options } }))
      .sort((a, b) => (b.lastConnectedAt ?? 0) - (a.lastConnectedAt ?? 0) || a.name.localeCompare(b.name))
  }

  async get(id: string): Promise<Session | undefined> {
    return (await this.list()).find((s) => s.id === id)
  }

  /** 新建或更新（按 id 判定）。返回落库后的记录。 */
  async save(input: SessionInput): Promise<Session> {
    const raw = await this.readRaw()
    const sessions = raw.version === 1 ? raw.devices.map((d) => SessionStore.migrateV1(d)) : raw.sessions
    const now = Date.now()
    const existing = input.id === undefined ? undefined : sessions.find((s) => s.id === input.id)

    let password: string | undefined
    if (input.plainPassword === null) password = undefined
    else if (input.plainPassword !== undefined && input.plainPassword !== '') {
      password = this.codec.encrypt(input.plainPassword)
    } else password = existing?.password

    const record: Session = {
      id: existing?.id ?? input.id ?? randomUUID(),
      name: input.name.trim() === '' ? (input.protocol === 'local' ? '本地终端' : input.host.trim()) : input.name.trim(),
      group: input.group.trim() === '' ? '未分组' : input.group.trim(),
      protocol: input.protocol,
      host: input.host.trim(),
      port: input.port,
      user: input.user.trim(),
      ...(password === undefined ? {} : { password }),
      rememberPassword: input.rememberPassword,
      options: { ...DEFAULT_OPTIONS, ...input.options },
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      connectCount: existing?.connectCount ?? 0,
      order: existing?.order ?? Date.now(),
      ...(existing?.lastConnectedAt === undefined ? {} : { lastConnectedAt: existing.lastConnectedAt }),
    }

    const index = sessions.findIndex((s) => s.id === record.id)
    if (index >= 0) sessions[index] = record
    else sessions.push(record)
    await this.write({ version: 2, sessions })
    return record
  }

  /** 更新分组内会话顺序（按传入 id 顺序赋 order）。 */
  async reorder(orderedIds: string[]): Promise<void> {
    const raw = await this.readRaw()
    const sessions = raw.version === 1 ? raw.devices.map((d) => SessionStore.migrateV1(d)) : raw.sessions
    const idx = new Map(orderedIds.map((id, i) => [id, i] as const))
    for (const s of sessions) {
      const order = idx.get(s.id)
      if (order !== undefined) s.order = order
    }
    await this.write({ version: 2, sessions })
  }

  /** 复制会话（新 id、"副本"命名、清空连接次数）。 */
  async duplicate(id: string): Promise<Session | undefined> {
    const raw = await this.readRaw()
    const sessions = raw.version === 1 ? raw.devices.map((d) => SessionStore.migrateV1(d)) : raw.sessions
    const orig = sessions.find((s) => s.id === id)
    if (orig === undefined) return undefined
    const now = Date.now()
    const copy: Session = {
      ...orig,
      id: randomUUID(),
      name: orig.name.trim() === '' ? `${orig.host}:${orig.port} 副本` : `${orig.name} 副本`,
      order: now,
      createdAt: now,
      updatedAt: now,
      connectCount: 0,
    }
    delete copy.lastConnectedAt
    sessions.push(copy)
    await this.write({ version: 2, sessions })
    return copy
  }

  /** 取出明文密码（连接时才解密，绝不回传渲染层）。 */
  async passwordOf(id: string): Promise<string | undefined> {
    const s = await this.get(id)
    if (s?.password === undefined) return undefined
    try {
      return this.codec.decrypt(s.password)
    } catch {
      return undefined
    }
  }

  async remove(id: string): Promise<boolean> {
    const list = await this.list()
    const next = list.filter((s) => s.id !== id)
    if (next.length === list.length) return false
    await this.write({ version: 2, sessions: next })
    return true
  }

  async markConnected(id: string, at = Date.now()): Promise<void> {
    const list = await this.list()
    const s = list.find((x) => x.id === id)
    if (s === undefined) return
    s.lastConnectedAt = at
    s.connectCount += 1
    await this.write({ version: 2, sessions: list })
  }

  async importJson(json: string): Promise<{ imported: number; skipped: number }> {
    const parsed = JSON.parse(json) as SessionFileV2 | Session[]
    const incoming = Array.isArray(parsed) ? parsed : parsed.sessions
    const list = await this.list()
    let imported = 0
    let skipped = 0
    for (const item of incoming ?? []) {
      if (typeof item?.id !== 'string' || typeof item.host !== 'string' || typeof item.port !== 'number') {
        skipped += 1
        continue
      }
      const index = list.findIndex((s) => s.id === item.id)
      if (index >= 0) list[index] = item
      else list.push(item)
      imported += 1
    }
    await this.write({ version: 2, sessions: list })
    return { imported, skipped }
  }

  async exportJson(): Promise<string> {
    const list = await this.list()
    return `${JSON.stringify({ version: 2, sessions: list }, null, 2)}\n`
  }

  async exportTo(path: string): Promise<string> {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, await this.exportJson(), 'utf8')
    return path
  }
}

export function sessionFileIn(dataDir: string): string {
  return join(dataDir, 'sessions.json')
}
