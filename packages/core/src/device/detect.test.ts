import { describe, expect, it } from 'vitest'
import { detectProfile, profileById } from './detect.js'
import { zteZxr10 } from './profiles/zte-zxr10.js'
import { huaweiVrp } from './profiles/huawei-vrp.js'
import { genericTelnet } from './profiles/generic-telnet.js'
import { matchesPrompt } from './profile.js'

describe('detectProfile', () => {
  it('ZTE banner → ZXR10 档案', () => {
    expect(detectProfile('Welcome to ZXR10 Carrier-Class High-end Router').id).toBe(zteZxr10.id)
  })
  it('Huawei banner → VRP 档案（真机文本）', () => {
    const banner = 'Huawei Versatile Routing Platform Software\nVRP (R) software, Version 8.240'
    expect(detectProfile(banner).id).toBe(huaweiVrp.id)
  })
  it('认不出时回落通用档案', () => {
    expect(detectProfile('some unknown device').id).toBe(genericTelnet.id)
  })
  it('通用档案能同时认 <HUAWEI> 与 rp2# 两种提示符', () => {
    expect(matchesPrompt('<HUAWEI>', genericTelnet)).toBe(true)
    expect(matchesPrompt('rp2#', genericTelnet)).toBe(true)
    expect(matchesPrompt('[HUAWEI]', genericTelnet)).toBe(true)
  })
  it('VRP 档案认用户视图与配置视图，不认命令行', () => {
    expect(matchesPrompt('<HUAWEI>', huaweiVrp)).toBe(true)
    expect(matchesPrompt('[HUAWEI]', huaweiVrp)).toBe(true)
    expect(matchesPrompt('display version', huaweiVrp)).toBe(false)
  })
  it('profileById 可按 id 取回', () => {
    expect(profileById('huawei-vrp')?.vendor).toBe('huawei')
    expect(profileById('nope')).toBeUndefined()
    expect(profileById(undefined)).toBeUndefined()
  })
})
