import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventBus } from '@coterm/core/obs/events'
import { SshTransport } from '@coterm/transport-ssh'
import type { SshAcceptEnv } from './accept-ssh.js'

export interface SftpAcceptResult {
  listed: number
  uploadOk: boolean
  readOk: boolean
  deleted: boolean
  multiUploadOk: boolean
  downloadOk: boolean
  progressEvents: number
  errors: string[]
}

/** SFTP 真机验收：列目录 / 单文件上传读回 / 多文件上传 / 下载回读 / 进度回调 / 删除（清理不留残留）。 */
export async function runSftpAcceptance(e: SshAcceptEnv): Promise<SftpAcceptResult> {
  const bus = new EventBus()
  const transport = new SshTransport({ bus })
  const errors: string[] = []
  const stamp = Date.now()
  const remote = `.coterm-sftp-${stamp}.txt`
  const remoteA = `.coterm-sftp-a-${stamp}.txt`
  const remoteB = `.coterm-sftp-b-${stamp}.bin`
  let listed = 0
  let uploadOk = false
  let readOk = false
  let deleted = false
  let multiUploadOk = false
  let downloadOk = false
  let progressEvents = 0
  const work = await mkdtemp(join(tmpdir(), 'coterm-sftp-work-'))
  try {
    await transport.connect({
      host: e.host,
      port: e.port,
      credentials: { user: e.user, password: e.pass },
      trustHostKey: true,
      timeoutMs: 20_000,
    })
    const sftp = await transport.openSftp()
    listed = (await sftp.list('.')).length

    // 单文件基本读写
    const content = Buffer.from('coterm sftp ok', 'utf8')
    await sftp.writeFile(remote, content)
    uploadOk = (await sftp.stat(remote)).size === content.length
    readOk = (await sftp.readFile(remote)).toString('utf8') === content.toString('utf8')
    await sftp.remove(remote)
    deleted = true

    // 多文件上传 + 进度回调
    const la = join(work, 'a.txt')
    const lb = join(work, 'b.bin')
    await writeFile(la, 'hello sftp a')
    await writeFile(lb, Buffer.alloc(48 * 1024, 9))
    await sftp.upload(la, remoteA, (_t, total) => {
      if (total > 0) progressEvents += 1
    })
    await sftp.upload(lb, remoteB, (_t, total) => {
      if (total > 0) progressEvents += 1
    })
    multiUploadOk =
      (await sftp.stat(remoteA)).size === Buffer.byteLength('hello sftp a') &&
      (await sftp.stat(remoteB)).size === 48 * 1024

    // 下载回读 + 进度回调
    const dl = join(work, 'a.dl')
    await sftp.download(remoteA, dl, (_t, total) => {
      if (total > 0) progressEvents += 1
    })
    downloadOk = (await readFile(dl)).toString('utf8') === 'hello sftp a'

    await sftp.remove(remoteA)
    await sftp.remove(remoteB)
    sftp.close()
  } catch (err) {
    errors.push((err as Error).message)
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => undefined)
    try {
      await transport.dispose()
    } catch {
      // ignore
    }
  }
  return { listed, uploadOk, readOk, deleted, multiUploadOk, downloadOk, progressEvents, errors }
}
