import type { DeviceProfile } from '../profile.js'

/**
 * ZTE ZXR10 M6000-3S 档案 —— 全部字段来自真机实测。
 *
 * 实测要点：
 * - `terminal length 0` 生效；华为式 `screen-length 0` 报 `%Error 140303`
 * - `terminal width {cols}` 生效（200 列实测输出 118 列），设备不协商 NAWS
 * - 服务端回显，客户端禁止 local echo
 * - 纯 ASCII、默认 80 列硬折行、`| include` 可用
 */
export const zteZxr10: DeviceProfile = {
  id: 'zte-zxr10',
  vendor: 'zte',
  model: 'ZXR10 M6000-3S',
  // 实测包含：rp2# / rp3(config)# / rp3(config-if)# / rp1(config-isis-0)#
  promptFamily: ['^[\\w.\\-~:/]{1,48}(?:\\([\\w.\\-/:]+\\))?[>#]\\s*$'],
  login: [
    { expect: 'Username:\\s*$', send: 'user' },
    { expect: 'Password:\\s*$', send: 'password' },
  ],
  pagingDisableCandidates: [
    'terminal length 0',
    'screen-length 0 temporary',
    'screen-length 0',
    'terminal length 512',
  ],
  widthCmdCandidates: ['terminal width {cols}', 'screen-width {cols}'],
  filterCandidates: ['| include {pattern}', '| grep {pattern}'],
  clockCmd: 'show clock',
  errorPatterns: ['%Error\\s+\\d{6}', 'Invalid input', 'Unrecognized command', 'Ambiguous command'],
}
