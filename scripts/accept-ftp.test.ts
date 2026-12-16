import { describe, expect, it } from 'vitest'
import { runFtpAcceptance } from './accept-ftp.js'

describe('accept: ftp', () => {
  it('真实 FTP 服务器：多文件上传/下载/新建/重命名/删除 + 进度回调', async () => {
    const r = await runFtpAcceptance()
    expect(r.errors).toEqual([])
    expect(r.listOk).toBe(true)
    expect(r.multiUploadOk).toBe(true)
    expect(r.progressEvents).toBeGreaterThan(0)
    expect(r.downloadOk).toBe(true)
    expect(r.mkdirOk).toBe(true)
    expect(r.renameOk).toBe(true)
    expect(r.deleteOk).toBe(true)
  }, 30_000)
})
