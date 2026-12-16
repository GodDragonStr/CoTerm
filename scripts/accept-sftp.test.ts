import { describe, expect, it } from 'vitest'
import { readSshAcceptEnv } from './accept-ssh.js'
import { runSftpAcceptance } from './accept-sftp.js'

const live = process.env['COTERM_SSH_HOST'] !== undefined && process.env['COTERM_SSH_HOST'] !== ''

describe.skipIf(!live)('SFTP 真机验收（只读+临时文件，必清理）', () => {
  it('列目录 / 单文件上传读回 / 多文件上传 / 下载 / 进度 / 删除', async () => {
    const r = await runSftpAcceptance(readSshAcceptEnv(process.env))
    console.log(JSON.stringify(r))
    expect(r.listed).toBeGreaterThan(0)
    expect(r.uploadOk).toBe(true)
    expect(r.readOk).toBe(true)
    expect(r.deleted).toBe(true)
    expect(r.multiUploadOk).toBe(true)
    expect(r.downloadOk).toBe(true)
    expect(r.progressEvents).toBeGreaterThan(0)
    expect(r.errors).toEqual([])
  }, 60_000)
})
