import type { DeviceProfile } from './profile.js'
import { zteZxr10 } from './profiles/zte-zxr10.js'
import { huaweiVrp } from './profiles/huawei-vrp.js'
import { genericTelnet } from './profiles/generic-telnet.js'

/**
 * 从登录 banner 里认厂牌。
 *
 * 只做"证据驱动"的识别：ZTE 认 `ZXR10` / `ZTE`，华为认 `Huawei` / `VRP` / `HUAWEI`，
 * 认不出就返回通用档案（能连、能敲命令，只是没有厂商专属的关分页与时钟命令）。
 */
export function detectProfile(banner: string): DeviceProfile {
  const text = banner.toLowerCase()
  if (text.includes('zxr10') || text.includes('zte ')) return zteZxr10
  if (text.includes('huawei') || text.includes('vrp') || text.includes('versatile routing platform')) return huaweiVrp
  return genericTelnet
}

export const PROFILES: Record<string, DeviceProfile> = {
  [zteZxr10.id]: zteZxr10,
  [huaweiVrp.id]: huaweiVrp,
  [genericTelnet.id]: genericTelnet,
}

export function profileById(id: string | undefined): DeviceProfile | undefined {
  return id === undefined ? undefined : PROFILES[id]
}
