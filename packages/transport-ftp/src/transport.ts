import { createReadStream, createWriteStream } from 'node:fs'
import { stat as fsStat } from 'node:fs/promises'
import { Transform, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export interface FileEntry {
  name: string
  path: string
  type: 'file' | 'dir' | 'link'
  size: number
  mtime: number
}

export interface FileTransfer {
  list(dir: string): Promise<FileEntry[]>
  stat(path: string): Promise<FileEntry>
  readFile(path: string): Promise<Buffer>
  writeFile(path: string, data: Buffer): Promise<void>
  download(remote: string, local: string, onProgress?: (transferred: number, total: number) => void): Promise<void>
  upload(local: string, remote: string, onProgress?: (transferred: number, total: number) => void): Promise<void>
  remove(path: string): Promise<void>
  mkdir(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  close(): void
}

export interface FtpConnectOptions {
  host: string
  port?: number
  user: string
  password: string
  /** FTPS（显式/隐式 TLS）。 */
  secure?: boolean
}

interface FtpFile {
  name: string
  type: string
  size: number
  date: Date
}

/** 供测试注入的最小 FTP 客户端接口（真实实现来自 `ftp` 包）。 */
export interface FtpClientLike {
  connect(cfg: Record<string, unknown>): void
  on(ev: 'ready', cb: () => void): void
  on(ev: 'error', cb: (e: Error) => void): void
  list(path: string, cb: (err: Error | null, list: FtpFile[]) => void): void
  get(path: string, cb: (err: Error | null, stream: Readable) => void): void
  put(input: Readable | Buffer, dest: string, cb: (err: Error | null) => void): void
  delete(path: string, cb: (err: Error | null) => void): void
  rename(a: string, b: string, cb: (err: Error | null) => void): void
  mkdir(path: string, cb: (err: Error | null) => void): void
  /** 可选：查询文件大小（用于下载进度）。 */
  size?(path: string, cb: (err: Error | null, size?: number | string) => void): void
  end(): void
}

export type FtpClientFactory = () => FtpClientLike | Promise<FtpClientLike>

async function defaultFactory(): Promise<FtpClientLike> {
  const mod = (await import('ftp')) as unknown as {
    Client?: new () => FtpClientLike
    default?: (new () => FtpClientLike) | { Client?: new () => FtpClientLike }
  }
  const Ctor =
    mod.Client ??
    (typeof mod.default === 'function' ? mod.default : mod.default?.Client)
  if (Ctor === undefined || typeof Ctor !== 'function') throw new Error('ftp 模块不可用（未找到 Client 构造函数）')
  return new Ctor()
}

function join(dir: string, name: string): string {
  if (dir === '.' || dir === '') return name
  return dir === '/' ? `/${name}` : `${dir.replace(/\/+$/, '')}/${name}`
}

function wrapFtp(client: FtpClientLike): FileTransfer {
  const listRaw = (dir: string): Promise<FileEntry[]> =>
    new Promise((resolve, reject) => {
      client.list(dir, (err, list) => {
        if (err) {
          reject(err)
          return
        }
        resolve(
          list.map((f) => ({
            name: f.name,
            path: join(dir, f.name),
            type: f.type === 'd' ? 'dir' : f.type === 'l' ? 'link' : 'file',
            size: f.size,
            mtime: f.date instanceof Date ? f.date.getTime() : Date.now(),
          })),
        )
      })
    })

  return {
    list: listRaw,
    async stat(p: string): Promise<FileEntry> {
      const name = p.split('/').pop() ?? p
      const parent = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) || '/' : '.'
      const found = (await listRaw(parent)).find((e) => e.name === name)
      if (found === undefined) throw new Error(`远端不存在：${p}`)
      return found
    },
    readFile(p: string): Promise<Buffer> {
      return new Promise((resolve, reject) => {
        client.get(p, (err, stream) => {
          if (err) {
            reject(err)
            return
          }
          const chunks: Buffer[] = []
          stream.on('data', (c) => chunks.push(Buffer.from(c as Buffer)))
          stream.on('end', () => resolve(Buffer.concat(chunks)))
          stream.on('error', reject)
        })
      })
    },
    writeFile(p: string, data: Buffer): Promise<void> {
      return new Promise((resolve, reject) => client.put(data, p, (err) => (err ? reject(err) : resolve())))
    },
    async download(remote: string, local: string, onProgress?: (transferred: number, total: number) => void): Promise<void> {
      const total =
        client.size === undefined
          ? 0
          : await new Promise<number>((resolve) => client.size?.(remote, (e, s) => resolve(e === null && s !== undefined ? Number(s) : 0)))
      const stream = await new Promise<Readable>((resolve, reject) => client.get(remote, (err, s) => (err ? reject(err) : resolve(s))))
      let transferred = 0
      const counter = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          transferred += chunk.length
          onProgress?.(transferred, total)
          cb(null, chunk)
        },
      })
      await pipeline(stream, counter, createWriteStream(local))
      onProgress?.(transferred, total > 0 ? total : transferred)
    },
    async upload(local: string, remote: string, onProgress?: (transferred: number, total: number) => void): Promise<void> {
      const total = await fsStat(local).then((s) => s.size).catch(() => 0)
      let transferred = 0
      const counter = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          transferred += chunk.length
          onProgress?.(transferred, total)
          cb(null, chunk)
        },
      })
      await new Promise<void>((resolve, reject) => client.put(createReadStream(local).pipe(counter), remote, (err) => (err ? reject(err) : resolve())))
      onProgress?.(transferred, total > 0 ? total : transferred)
    },
    remove(p: string): Promise<void> {
      return new Promise((resolve, reject) => client.delete(p, (err) => (err ? reject(err) : resolve())))
    },
    mkdir(p: string): Promise<void> {
      return new Promise((resolve, reject) => client.mkdir(p, (err) => (err ? reject(err) : resolve())))
    },
    rename(from: string, to: string): Promise<void> {
      return new Promise((resolve, reject) => client.rename(from, to, (err) => (err ? reject(err) : resolve())))
    },
    close(): void {
      client.end()
    },
  }
}

/** 连接 FTP/FTPS 并返回统一文件传输会话。 */
export async function connectFtp(o: FtpConnectOptions, factory: FtpClientFactory = defaultFactory): Promise<FileTransfer> {
  const client = await factory()
  return new Promise<FileTransfer>((resolve, reject) => {
    let settled = false
    client.on('ready', () => {
      if (settled) return
      settled = true
      resolve(wrapFtp(client))
    })
    client.on('error', (e) => {
      if (settled) return
      settled = true
      reject(e)
    })
    try {
      client.connect({ host: o.host, port: o.port ?? 21, user: o.user, password: o.password, ...(o.secure === true ? { secure: true } : {}) })
    } catch (err) {
      if (!settled) {
        settled = true
        reject(err as Error)
      }
    }
  })
}
