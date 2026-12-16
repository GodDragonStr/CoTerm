import { describe, expect, it } from 'vitest'
import { readAcceptEnv, runAcceptance } from './accept-zte.js'
import { huaweiVrp } from '@coterm/core/device/profiles/huawei-vrp'

describe('readAcceptEnv', () => {
  it('缺环境变量时给出明确缺失项', () => {
    expect(() => readAcceptEnv({})).toThrow(/COTERM_HOST/)
  })
  it('环境变量齐备时解析端口为数字', () => {
    const env = readAcceptEnv({ COTERM_HOST: 'h', COTERM_PORT: '31018', COTERM_USER: 'u', COTERM_PASS: 'p' })
    expect(env.port).toBe(31018)
  })
  it('端口非法时报错', () => {
    expect(() => readAcceptEnv({ COTERM_HOST: 'h', COTERM_PORT: '0', COTERM_USER: 'u', COTERM_PASS: 'p' })).toThrow(/1–65535/)
  })
})

const live = process.env['COTERM_HOST'] !== undefined && process.env['COTERM_HOST'] !== ''

describe.skipIf(!live)('ZTE 真机验收', () => {
  it('登录 / 关分页 / show version / 时钟偏差 全部通过', async () => {
    const summary = await runAcceptance(readAcceptEnv(process.env))
    console.log(JSON.stringify(summary, null, 2))
    expect(summary.ok).toBe(true)
    expect(summary.errors).toEqual([])
  }, 60_000)
})

const hwEnv = {
  host: process.env['COTERM_HW_HOST'] ?? '',
  port: process.env['COTERM_HW_PORT'] ?? '23',
  user: process.env['COTERM_HW_USER'] ?? '',
  pass: process.env['COTERM_HW_PASS'] ?? '',
}
const hwLive = hwEnv.host !== '' && hwEnv.user !== '' && hwEnv.pass !== ''

describe.skipIf(!hwLive)('Huawei 真机验收（只读）', () => {
  it('登录 / 关分页 / display version / 时钟 全部通过', async () => {
    const summary = await runAcceptance(
      { host: hwEnv.host, port: Number(hwEnv.port), user: hwEnv.user, pass: hwEnv.pass },
      { profile: huaweiVrp, versionCmd: 'display version', minVersionLines: 15 },
    )
    console.log(JSON.stringify(summary, null, 2))
    expect(summary.ok).toBe(true)
    expect(summary.errors).toEqual([])
  }, 90_000)
})
