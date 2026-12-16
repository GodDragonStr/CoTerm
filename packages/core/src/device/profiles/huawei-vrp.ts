import type { DeviceProfile } from '../profile.js'

/**
 * Huawei VRP 档案 —— 字段来自真机实测。
 *
 * 实测（NetEngine 8000 M14 / VRP 8.240 / V800R024C00SPC500）：
 * - 用户视图提示符 `<HUAWEI>`，配置视图 `[HUAWEI]`
 * - 分页标记 `---- More ----`；`display version` 首屏 36 页
 * - `screen-length 0 temporary` 生效（回显：仅对当前用户终端接口生效）
 * - `display clock` 输出 `2026-11-16 11:08:46` + `Time Zone(DefaultZoneName) : UTC`
 * - 全程 0 个 IAC，服务端回显
 */
export const huaweiVrp: DeviceProfile = {
  id: 'huawei-vrp',
  vendor: 'huawei',
  model: 'NetEngine 8000 M14',
  // <HUAWEI> / [HUAWEI] / [HUAWEI-GigabitEthernet0/0/1]
  promptFamily: ['^[<\\[][\\w.\\-/:]+[>\\]]\\s*$'],
  login: [
    { expect: 'Username:\\s*$', send: 'user' },
    { expect: 'Password:\\s*$', send: 'password' },
  ],
  // 只影响当前会话，不动持久配置（真机已验证）
  pagingDisableCandidates: ['screen-length 0 temporary', 'screen-length 0', 'screen-length disable'],
  // VRP 没有宽度命令；宽度由客户端渲染决定
  widthCmdCandidates: [],
  filterCandidates: [],
  clockCmd: 'display clock',
  errorPatterns: ['Error:', 'Wrong parameter', 'Unrecognized command', 'Incomplete command', 'Too many parameters', 'Ambiguous command'],
}
