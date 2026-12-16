/**
 * 本地回显与设备回显的对账规则。
 *
 * 真机行为（实测 ZXR10）：
 * - 逐字符回显，每个字符一个 chunk；
 * - 输入 `?` 后设备会重画整行（帮助 + `rp2#sho c`），**不带 `?`**；
 * - 退格回显是 `\b \b` 擦除序列。
 *
 * 所以设备回显永远权威：只要设备有数据到达，本地回显立即让位；
 * 本地回显只用于"设备还没回"的那段空档（刷屏/慢链路时打字才不会没反应）。
 */
export function reconcileLocalEcho(partial: string, localEcho: string): string {
  if (localEcho === '') return ''
  // 设备清空了当前行：本地回显作废
  if (partial === '') return ''
  // 设备已经回显到本地输入中的某一段（前缀重叠）→ 设备权威，本地回显整体让位。
  // 这一条同时覆盖三种真实情况：
  //   * 逐字符回显追平（partial 以 "sh" 结尾）
  //   * `?` 触发重画整行且 ? 被消费（partial 以 "sho c" 结尾）
  //   * 退格被擦除（设备删掉一个字符后 partial 变短）
  for (let keep = Math.min(localEcho.length, partial.length); keep > 0; keep--) {
    if (partial.endsWith(localEcho.slice(0, keep))) return ''
  }
  // 完全没有重叠：设备还没回显（刷屏/慢链路），保留本地输入
  return localEcho
}

/** 当前输入行要显示什么：提示符（来自设备）+ 已确认回显 + 未确认的本地回显。 */
export function currentInputLine(partial: string, localEcho: string): string {
  if (localEcho === '') return partial
  if (partial.endsWith(localEcho)) return partial
  return `${partial}${localEcho}`
}
