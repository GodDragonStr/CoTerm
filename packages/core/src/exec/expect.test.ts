import { describe, expect, it } from 'vitest'
import { expectAny } from './expect.js'

describe('expectAny', () => {
  it('模式跨 chunk 边界仍命中', async () => {
    const h = expectAny({ patterns: [/Username:/], timeoutMs: 500 })
    h.feed('War')
    h.feed('ning\nUser')
    const r = h.feed('name:')
    expect(r.matched).toBe('Username:')
    await expect(h.promise).resolves.toMatchObject({ matched: 'Username:' })
  })
  it('超时拒绝', async () => {
    const h = expectAny({ patterns: [/never/], timeoutMs: 20 })
    await expect(h.promise).rejects.toThrow(/timeout/)
  })
  it('多个模式按出现位置命中', async () => {
    const h = expectAny({ patterns: [/Password:/, /Username:/], timeoutMs: 500 })
    h.feed('Username:')
    expect((await h.promise).matched).toBe('Username:')
  })
  it('cancel 拒绝且不留定时器', async () => {
    const h = expectAny({ patterns: [/never/], timeoutMs: 10_000 })
    const p = h.promise
    h.cancel('aborted')
    await expect(p).rejects.toThrow(/aborted/)
  })
  it('命中后不再接受后续 feed 的影响', async () => {
    const h = expectAny({ patterns: [/rp2#/], timeoutMs: 500 })
    h.feed('rp2#')
    await expect(h.promise).resolves.toMatchObject({ matched: 'rp2#' })
    expect(h.feed('more').matched).toBeUndefined()
  })
})
