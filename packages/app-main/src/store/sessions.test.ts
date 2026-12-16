import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SessionStore, plainCodec, validateSession } from './sessions.js'

async function store(): Promise<SessionStore> {
  const dir = await mkdtemp(join(tmpdir(), 'sess-'))
  return new SessionStore(join(dir, 'sessions.json'), plainCodec)
}

const base = {
  name: 'rp3',
  group: '团队公共仿真环境',
  protocol: 'telnet' as const,
  host: '10.0.0.9',
  port: 31018,
  user: 'who',
  rememberPassword: true,
  options: { backspace: 'bs' as const, sendArrows: true, trustHostKey: false, allowLegacy: false },
}

describe('会话库 v2', () => {
  it('保存后能读回名称/分组/密码（密码可解密）', async () => {
    const s = await store()
    const saved = await s.save({ ...base, plainPassword: 'Rosng1qaz' })
    const list = await s.list()
    expect(list).toHaveLength(1)
    expect(list[0]?.name).toBe('rp3')
    expect(list[0]?.group).toBe('团队公共仿真环境')
    expect(await s.passwordOf(saved.id)).toBe('Rosng1qaz')
    // 落盘的是密文，不是明文
    expect(list[0]?.password).not.toContain('Rosng1qaz')
  })

  it('改端口/协议后 id 不变，且只有一条记录（旧实现的核心 bug）', async () => {
    const s = await store()
    const a = await s.save({ ...base, plainPassword: 'x' })
    const b = await s.save({ ...base, id: a.id, port: 23, protocol: 'telnet', plainPassword: undefined })
    expect(b.id).toBe(a.id)
    const list = await s.list()
    expect(list).toHaveLength(1)
    expect(list[0]?.port).toBe(23)
    // 未传新密码时保留旧密码
    expect(await s.passwordOf(a.id)).toBe('x')
  })

  it('plainPassword: null 表示清除密码', async () => {
    const s = await store()
    const a = await s.save({ ...base, plainPassword: 'x' })
    await s.save({ ...base, id: a.id, plainPassword: null })
    expect(await s.passwordOf(a.id)).toBeUndefined()
  })

  it('v1 自动迁移为 v2（分配 uuid、保留参数）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mig-'))
    const file = join(dir, 'sessions.json')
    await writeFile(
      file,
      JSON.stringify({
        version: 1,
        devices: [{ id: 'ssh://10.1.1.1:22', name: 'old', group: 'g', protocol: 'ssh', host: '10.1.1.1', port: 22, user: 'root', connectCount: 3 }],
      }),
      'utf8',
    )
    const s = new SessionStore(file, plainCodec)
    const list = await s.list()
    expect(list).toHaveLength(1)
    expect(list[0]?.id).not.toBe('ssh://10.1.1.1:22')
    expect(list[0]?.connectCount).toBe(3)
    expect(list[0]?.rememberPassword).toBe(false)
  })

  it('连接记忆：次数与时间', async () => {
    const s = await store()
    const a = await s.save(base)
    await s.markConnected(a.id, 111)
    await s.markConnected(a.id, 222)
    const rec = (await s.list())[0]
    expect(rec?.connectCount).toBe(2)
    expect(rec?.lastConnectedAt).toBe(222)
  })

  it('导出→导入往返', async () => {
    const a = await store()
    await a.save({ ...base, plainPassword: 'pw' })
    const json = await a.exportJson()
    const b = await store()
    const r = await b.importJson(json)
    expect(r.imported).toBe(1)
    expect((await b.list())[0]?.name).toBe('rp3')
  })
})

describe('保存校验', () => {
  it('缺主机/端口/用户名 → 错误（阻止保存）', () => {
    const r = validateSession({ ...base, host: '', user: '', port: 70000 })
    expect(r.errors['host']).toBeDefined()
    expect(r.errors['port']).toBeDefined()
    expect(r.errors['user']).toBeDefined()
  })

  it('ssh + telnet 端口 → 警告（不阻止）', () => {
    const r = validateSession({ ...base, protocol: 'ssh', port: 31018 })
    expect(r.errors).toEqual({})
    expect(r.warnings[0]).toContain('telnet')
  })
})
