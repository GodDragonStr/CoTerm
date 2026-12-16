import type { DeviceProfile } from '../profile.js'

/**
 * 通用 telnet 档案：只够完成登录与提示符识别，用于"还没认出厂牌"时先连上。
 * 连上后由 `detectProfile()` 根据 banner 换成具体档案，再跑能力探测。
 */
export const genericTelnet: DeviceProfile = {
  id: 'generic-telnet',
  vendor: 'generic',
  promptFamily: [
    // 普通视图：rp2# / switch> ；配置视图：rp3(config)# / rp3(config-if)#
    '^[\\w.\\-]{1,48}(?:\\([\\w.\\-/:]+\\))?[>#]\\s*$',
    // 华为风格：<HUAWEI> / [HUAWEI-GigabitEthernet0/0/1]
    '^[<\\[][\\w.\\-/:]+[>\\]]\\s*$',
    // Linux/bash： [root@vm64 ~]# 、user@host:~$ 、[root@host /etc]#
    '^[\\[][\\w.\\-]+@[\\w.\\-]+[^\\]]*[\\]](#|\\$|%)\\s*$',
    // zsh %# 普通用户显示 %、root 显示 #；bash 显示 $ / #
    '^[\\w.\\-]+@[\\w.\\-]+:.*[$#%]\\s*$',
  ],
  login: [
    { expect: '(Username|Login|User name):\\s*$', send: 'user' },
    { expect: 'Password:\\s*$', send: 'password' },
  ],
  pagingDisableCandidates: ['terminal length 0', 'screen-length 0 temporary', 'screen-length 0'],
  widthCmdCandidates: [],
  filterCandidates: [],
  errorPatterns: ['%Error', 'Error:', 'Invalid input', 'Unrecognized command'],
}
