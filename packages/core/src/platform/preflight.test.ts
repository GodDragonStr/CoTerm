import { describe, expect, it } from 'vitest'
import { checkPreflight } from './preflight.js'

const LDCONFIG = `libgtk-3.so.0 (libc6,x86-64) => /lib64/libgtk-3.so.0
libnss3.so (libc6,x86-64) => /lib64/libnss3.so
libsecret-1.so.0 (libc6,x86-64) => /lib64/libsecret-1.so.0
libX11.so.6 (libc6,x86-64) => /lib64/libX11.so.6
libssl.so.1.1 (libc6,x86-64) => /lib64/libssl.so.1.1`

describe('checkPreflight', () => {
  it('基线机产物通过', () => {
    const r = checkPreflight({ lddVersion: 'ldd (GNU libc) 2.28', ldconfigOutput: LDCONFIG })
    expect(r).toEqual({ ok: true, missing: [], warnings: [], glibcTooOld: false })
  })
  it('缺可选库（libsecret）只降级为警告，不阻断', () => {
    const r = checkPreflight({
      lddVersion: 'ldd (GNU libc) 2.28',
      ldconfigOutput: LDCONFIG.replace('libsecret-1.so.0', 'libsecret-9.so.0'),
    })
    expect(r.ok).toBe(true)
    expect(r.missing).toEqual([])
    expect(r.warnings).toEqual(['libsecret-1.so.0'])
  })

  it('缺必需库（libgtk-3）才阻断', () => {
    const r = checkPreflight({
      lddVersion: 'ldd (GNU libc) 2.28',
      ldconfigOutput: LDCONFIG.replace('libgtk-3.so.0', 'libgtk-9.so.0'),
    })
    expect(r.ok).toBe(false)
    expect(r.missing).toEqual(['libgtk-3.so.0'])
  })

  it('只有 libssl 3.x 的现代发行版不误判为缺库', () => {
    const r = checkPreflight({
      lddVersion: 'ldd (GNU libc) 2.31',
      ldconfigOutput: LDCONFIG.replace('libssl.so.1.1', 'libssl.so.3'),
    })
    expect(r.ok).toBe(true)
    expect(r.missing).toEqual([])
  })
  it('glibc 2.27 判定过旧', () => {
    const r = checkPreflight({ lddVersion: 'ldd (GNU libc) 2.27', ldconfigOutput: LDCONFIG })
    expect(r.glibcTooOld).toBe(true)
  })
  it('版本比较按数值而非字典序（2.9 < 2.28）', () => {
    const r = checkPreflight({ lddVersion: 'ldd (GNU libc) 2.9', ldconfigOutput: LDCONFIG })
    expect(r.glibcTooOld).toBe(true)
  })
  it('多个必需库缺失全部列出且顺序稳定', () => {
    const r = checkPreflight({
      lddVersion: 'ldd (GNU libc) 2.28',
      ldconfigOutput: LDCONFIG.replace('libnss3.so', 'libnss9.so').replace('libX11.so.6', 'libX99.so.6'),
    })
    expect(r.missing).toEqual(['libnss3.so', 'libX11.so.6'])
  })
})
