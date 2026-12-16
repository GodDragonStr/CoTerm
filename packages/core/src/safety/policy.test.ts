import { describe, expect, it } from 'vitest'
import { CommandPolicy } from './policy.js'

describe('CommandPolicy 默认名单', () => {
  const policy = new CommandPolicy()

  it('只读命令放行', () => {
    for (const cmd of ['show version', 'display current-configuration', 'ping 10.0.0.1', 'show reload-counter']) {
      expect(policy.check(cmd)).toBe('allow')
    }
  })

  it('危险写命令进入审批', () => {
    for (const cmd of ['reload', 'reload in 5', 'reboot', 'reset slot 3', 'format flash:', 'delete file', 'write erase', 'commit']) {
      expect(policy.check(cmd)).toBe('confirm')
    }
  })

  it('大小写不敏感', () => {
    expect(policy.check('RELOAD')).toBe('confirm')
    expect(policy.check('Write Erase')).toBe('confirm')
  })

  it('no 开头的配置命令进入审批', () => {
    expect(policy.check('no shutdown')).toBe('confirm')
    expect(policy.check('no ip route-static 0.0.0.0')).toBe('confirm')
  })

  it('空命令放行', () => {
    expect(policy.check('   ')).toBe('allow')
  })
})

describe('CommandPolicy 自定义名单', () => {
  it('deny 优先于 confirm', () => {
    const policy = new CommandPolicy({ deny: ['^\\s*format'], confirm: ['^\\s*format'] })
    expect(policy.check('format flash:')).toBe('deny')
  })

  it('自定义 confirm 覆盖默认不生效（仅用配置）', () => {
    const policy = new CommandPolicy({ confirm: ['^\\s*upgrade'] })
    expect(policy.check('upgrade bootrom')).toBe('confirm')
    expect(policy.check('reload')).toBe('allow')
  })

  it('坏正则被跳过而不抛错', () => {
    const policy = new CommandPolicy({ confirm: ['([unclosed'] })
    expect(policy.check('reload')).toBe('allow')
  })
})
