export interface PreflightInput {
  /** `ldd --version` 的首行输出。 */
  lddVersion: string
  /** `ldconfig -p` 的输出。 */
  ldconfigOutput: string
}

export interface PreflightResult {
  ok: boolean
  /** 缺了就不能启动的库。 */
  missing: string[]
  /** 缺了功能会降级、但不该阻断连接的库（现代发行版常见）。 */
  warnings: string[]
  glibcTooOld: boolean
}

/** Electron 30 启动必需：缺任一即开不了窗。 */
export const REQUIRED_LIBS = ['libgtk-3.so.0', 'libnss3.so', 'libX11.so.6'] as const

/**
 * 可选依赖：缺了只降级（凭据不走系统 keyring 等），不该拦着用户连设备。
 * `libssl.so.1.1` 在现代发行版上早已是 3.x，硬要求会误判"缺库"从而拒绝启动。
 */
export const OPTIONAL_LIBS = ['libsecret-1.so.0', 'libssl.so.1.1'] as const

export const MIN_GLIBC = [2, 28] as const

/**
 * 启动自检：缺库时给中文可操作提示，而不是白屏或一句 "Segmentation fault"。
 * 纯函数，输入来自 `ldd --version` 与 `ldconfig -p`，便于在任意机器上单测。
 */
export function checkPreflight(input: PreflightInput): PreflightResult {
  const glibcTooOld = isOlder(readGlibc(input.lddVersion), MIN_GLIBC)
  const missing = REQUIRED_LIBS.filter((lib) => !hasLib(input.ldconfigOutput, lib))
  const warnings = OPTIONAL_LIBS.filter((lib) => !hasLib(input.ldconfigOutput, lib))
  return { ok: !glibcTooOld && missing.length === 0, missing, warnings, glibcTooOld }
}

export function readGlibc(lddVersion: string): [number, number] {
  const match = /(\d+)\.(\d+)/.exec(lddVersion)
  if (match === null) return [0, 0]
  return [Number(match[1]), Number(match[2])]
}

function isOlder(actual: [number, number], minimum: readonly [number, number]): boolean {
  if (actual[0] !== minimum[0]) return actual[0] < minimum[0]
  return actual[1] < minimum[1]
}

function hasLib(ldconfigOutput: string, soName: string): boolean {
  const escaped = soName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|\\s)${escaped}(\\s|$)`, 'm').test(ldconfigOutput)
}
