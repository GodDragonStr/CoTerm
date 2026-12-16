/** 设备档案（spec §9）。命令一律视为"候选"，运行时按链探测并缓存。 */

export type LineSend = 'user' | 'password' | 'literal'

export interface LoginStep {
  /** 等待的正则源码。 */
  expect: string
  send: LineSend
  literal?: string
}

export interface DeviceProfile {
  id: string
  vendor: 'zte' | 'huawei' | 'cisco' | 'generic'
  model?: string
  /** 提示符族正则源码（多条，任一命中即视为提示符）。 */
  promptFamily: string[]
  login: LoginStep[]
  pagingDisableCandidates: string[]
  /** 含 `{cols}` 占位。 */
  widthCmdCandidates: string[]
  /** 含 `{pattern}` 占位。 */
  filterCandidates: string[]
  clockCmd?: string
  errorPatterns: string[]
}

const regexCache = new WeakMap<DeviceProfile, RegExp[]>()

function compiled(profile: DeviceProfile): RegExp[] {
  let list = regexCache.get(profile)
  if (list === undefined) {
    list = profile.promptFamily.map((src) => new RegExp(src))
    regexCache.set(profile, list)
  }
  return list
}

/** 判断一行文本是否是提示符（提示符族任一正则命中）。 */
export function matchesPrompt(text: string, profile: DeviceProfile): boolean {
  return compiled(profile).some((re) => re.test(text))
}

/** 错误行判定（设备报错格式，如 `%Error 140303: ...`）。 */
export function matchesError(text: string, profile: DeviceProfile): boolean {
  return profile.errorPatterns.some((src) => new RegExp(src).test(text))
}
