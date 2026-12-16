import { createServer } from 'node:net'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connectFtp } from '@coterm/transport-ftp'

export interface FtpAcceptResult {
  listOk: boolean
  multiUploadOk: boolean
  progressEvents: number
  downloadOk: boolean
  mkdirOk: boolean
  renameOk: boolean
  deleteOk: boolean
  errors: string[]
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address()
      const port = typeof addr === 'object' && addr !== null ? addr.port : 0
      s.close(() => resolve(port))
    })
  })
}

interface FtpSrvLike {
  on(ev: string, cb: (...args: unknown[]) => void): void
  listen(): Promise<unknown>
  close(): Promise<void>
}

/** 真实 FTP 验收：本地起 `ftp-srv`，用我们的 connectFtp 做列出/多文件上传/下载/新建目录/重命名/删除，并采集进度回调。 */
export async function runFtpAcceptance(): Promise<FtpAcceptResult> {
  const result: FtpAcceptResult = {
    listOk: false,
    multiUploadOk: false,
    progressEvents: 0,
    downloadOk: false,
    mkdirOk: false,
    renameOk: false,
    deleteOk: false,
    errors: [],
  }
  const root = await mkdtemp(join(tmpdir(), 'coterm-ftp-root-'))
  const work = await mkdtemp(join(tmpdir(), 'coterm-ftp-local-'))
  const port = await freePort()
  const pasvPort = await freePort()
  const mod = (await import('ftp-srv')) as unknown as {
    FtpSrv?: new (o: Record<string, unknown>) => FtpSrvLike
    default?: { FtpSrv: new (o: Record<string, unknown>) => FtpSrvLike }
  }
  const FtpSrv = mod.FtpSrv ?? mod.default?.FtpSrv
  if (FtpSrv === undefined) {
    result.errors.push('ftp-srv 未导出 FtpSrv')
    return result
  }
  const silent: unknown = new Proxy(function () {} as never, {
    get: () => silent,
    apply: () => silent,
  })
  const srv = new FtpSrv({
    url: `ftp://127.0.0.1:${port}`,
    pasv_url: '127.0.0.1',
    pasv_min: pasvPort,
    pasv_max: pasvPort,
    anonymous: true,
    log: silent,
  })
  srv.on('login', (_data: unknown, resolve: unknown) => {
    ;(resolve as (v: unknown) => void)({ root })
  })
  await srv.listen()
  try {
    const t = await connectFtp({ host: '127.0.0.1', port, user: 'anonymous', password: 'anonymous@' })
    const a = join(work, 'a.txt')
    const b = join(work, 'b.bin')
    await writeFile(a, 'hello ftp a')
    await writeFile(b, Buffer.alloc(64 * 1024, 7))
    let progress = 0
    await t.upload(a, 'a.txt', (_transferred, total) => {
      if (total > 0) progress += 1
    })
    await t.upload(b, 'b.bin', (_transferred, total) => {
      if (total > 0) progress += 1
    })
    result.progressEvents = progress

    const entries = await t.list('.')
    result.listOk = entries.some((e) => e.name === 'a.txt') && entries.some((e) => e.name === 'b.bin')
    result.multiUploadOk = (await t.stat('a.txt')).size === Buffer.byteLength('hello ftp a') && (await t.stat('b.bin')).size === 64 * 1024

    const dl = join(work, 'a.dl')
    await t.download('a.txt', dl, () => {})
    const dlContent = (await readFile(dl)).toString('utf8')
    result.downloadOk = dlContent === 'hello ftp a'
    if (!result.downloadOk) result.errors.push(`download mismatch: ${JSON.stringify(dlContent)}`)

    await t.mkdir('dir1')
    result.mkdirOk = (await t.list('.')).some((e) => e.name === 'dir1' && e.type === 'dir')

    await t.rename('a.txt', 'renamed.txt')
    result.renameOk = (await t.list('.')).some((e) => e.name === 'renamed.txt') && !(await t.list('.')).some((e) => e.name === 'a.txt')

    await t.remove('renamed.txt')
    await t.remove('b.bin')
    result.deleteOk = !(await t.list('.')).some((e) => e.name === 'renamed.txt' || e.name === 'b.bin')
    t.close()
  } catch (err) {
    result.errors.push((err as Error).message)
  } finally {
    try {
      await srv.close()
    } catch {
      // ignore
    }
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
    await rm(work, { recursive: true, force: true }).catch(() => undefined)
  }
  // 确认服务器根目录里确实落在本地文件系统（readdir 仅用于避免未使用告警）
  await readdir(root).catch(() => [])
  return result
}
