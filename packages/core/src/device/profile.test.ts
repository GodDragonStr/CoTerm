import { describe, expect, it } from 'vitest'
import { matchesPrompt } from './profile.js'
import { zteZxr10 } from './profiles/zte-zxr10.js'

describe('ZTE ZXR10 档案', () => {
  it('识别特权与用户提示符', () => {
    expect(matchesPrompt('rp2#', zteZxr10)).toBe(true)
    expect(matchesPrompt('rp2>', zteZxr10)).toBe(true)
    expect(matchesPrompt('rp2# ', zteZxr10)).toBe(true)
  })
  it('不把命令输出当提示符', () => {
    expect(matchesPrompt('show version', zteZxr10)).toBe(false)
    expect(matchesPrompt('sh', zteZxr10)).toBe(false)
  })
  it('档案命令与实测一致', () => {
    expect(zteZxr10.pagingDisableCandidates[0]).toBe('terminal length 0')
    expect(zteZxr10.widthCmdCandidates[0]).toBe('terminal width {cols}')
    expect(zteZxr10.login.map((s) => s.send)).toEqual(['user', 'password'])
  })
  it('候选链顺序遵循 Global Constraints', () => {
    expect(zteZxr10.pagingDisableCandidates).toEqual([
      'terminal length 0',
      'screen-length 0 temporary',
      'screen-length 0',
      'terminal length 512',
    ])
  })
})

describe('真机提示符（配置视图带括号）', () => {
  it('ZTE 配置模式 rp3(config)# / rp3(config-if)#', async () => {
    const { genericTelnet } = await import('./profiles/generic-telnet.js')
    for (const p of ['rp3(config)#', 'rp3(config-if)#', 'rp1(config-isis-0)#', 'rp2#']) {
      expect(matchesPrompt(p, zteZxr10)).toBe(true)
      expect(matchesPrompt(p, genericTelnet)).toBe(true)
    }
  })
  it('本地/SSH shell 提示符：zsh % / bash $ / root #', async () => {
    const { genericTelnet } = await import('./profiles/generic-telnet.js')
    for (const p of ['user@host:~ % ', 'user@host:~/work $ ', 'root@host:/etc # ', '[root@host ~]#']) {
      expect(matchesPrompt(p, genericTelnet)).toBe(true)
    }
    expect(matchesPrompt('echo done', genericTelnet)).toBe(false)
  })
  it('华为各视图（含接口名里的斜杠）', async () => {
    const { huaweiVrp } = await import('./profiles/huawei-vrp.js')
    for (const p of ['<HUAWEI>', '[HUAWEI]', '[HUAWEI-GigabitEthernet0/0/1]']) {
      expect(matchesPrompt(p, huaweiVrp)).toBe(true)
    }
  })
})
