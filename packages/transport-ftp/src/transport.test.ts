import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { connectFtp, type FtpClientLike } from './transport.js'

interface FtpFileLike {
  name: string
  type: string
  size: number
  date: Date
}

class FakeFtp implements FtpClientLike {
  files = new Map<string, Buffer>()
  dirs = new Set<string>()
  private readyCb: (() => void) | undefined
  private errorCb: ((e: Error) => void) | undefined

  on(ev: 'ready' | 'error', cb: (() => void) | ((e: Error) => void)): void {
    if (ev === 'ready') this.readyCb = cb as () => void
    else this.errorCb = cb as (e: Error) => void
  }
  connect(): void {
    queueMicrotask(() => this.readyCb?.())
  }
  private children(dir: string): FtpFileLike[] {
    const norm = dir === '.' ? '' : dir.replace(/\/+$/, '')
    const out: FtpFileLike[] = []
    const prefix = norm === '' ? '' : `${norm}/`
    for (const [p, buf] of this.files) {
      if (p.startsWith(prefix) && !p.slice(prefix.length).includes('/')) out.push({ name: p.slice(prefix.length), type: '-', size: buf.length, date: new Date(0) })
    }
    for (const d of this.dirs) {
      if (d.startsWith(prefix) && d !== norm && !d.slice(prefix.length).includes('/')) out.push({ name: d.slice(prefix.length), type: 'd', size: 0, date: new Date(0) })
    }
    return out
  }
  list(dir: string, cb: (err: Error | null, list: FtpFileLike[]) => void): void {
    cb(null, this.children(dir))
  }
  get(path: string, cb: (err: Error | null, stream: Readable) => void): void {
    const b = this.files.get(path)
    if (b === undefined) {
      cb(new Error('not found'), Readable.from([]))
      return
    }
    cb(null, Readable.from([b]))
  }
  put(input: Readable | Buffer, dest: string, cb: (err: Error | null) => void): void {
    if (Buffer.isBuffer(input)) {
      this.files.set(dest, Buffer.from(input))
      cb(null)
      return
    }
    const chunks: Buffer[] = []
    input.on('data', (c) => chunks.push(Buffer.from(c as Buffer)))
    input.on('end', () => {
      this.files.set(dest, Buffer.concat(chunks))
      cb(null)
    })
  }
  delete(path: string, cb: (err: Error | null) => void): void {
    this.files.delete(path)
    cb(null)
  }
  rename(a: string, b: string, cb: (err: Error | null) => void): void {
    const buf = this.files.get(a)
    if (buf !== undefined) {
      this.files.delete(a)
      this.files.set(b, buf)
    }
    cb(null)
  }
  mkdir(path: string, cb: (err: Error | null) => void): void {
    this.dirs.add(path)
    cb(null)
  }
  end(): void {
    // no-op
  }
  fail(err: Error): void {
    this.errorCb?.(err)
  }
}

describe('FtpTransfer（注入假客户端）', () => {
  it('连接→写→读→列→删→建目录→改名 全链路', async () => {
    const fake = new FakeFtp()
    const ft = await connectFtp({ host: 'h', user: 'u', password: 'p' }, () => fake)

    await ft.writeFile('a.txt', Buffer.from('hello'))
    expect((await ft.readFile('a.txt')).toString('utf8')).toBe('hello')

    const list1 = await ft.list('.')
    expect(list1.find((e) => e.name === 'a.txt')?.type).toBe('file')

    const st = await ft.stat('a.txt')
    expect(st.size).toBe(5)

    await ft.mkdir('d')
    expect((await ft.list('.')).some((e) => e.name === 'd' && e.type === 'dir')).toBe(true)

    await ft.rename('a.txt', 'b.txt')
    expect((await ft.list('.')).some((e) => e.name === 'b.txt')).toBe(true)

    await ft.remove('b.txt')
    expect((await ft.list('.')).some((e) => e.name === 'b.txt')).toBe(false)
    ft.close()
  })

  it('连接错误会拒绝', async () => {
    const fake = new FakeFtp()
    fake.connect = () => queueMicrotask(() => fake.fail(new Error('auth failed')))
    await expect(connectFtp({ host: 'h', user: 'u', password: 'p' }, () => fake)).rejects.toThrow(/auth failed/)
  })
})
