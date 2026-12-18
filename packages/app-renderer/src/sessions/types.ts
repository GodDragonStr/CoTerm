/** 连接草稿（渲染层 → 主进程 connect 的参数形状）。 */
export interface DeviceDraft {
  /** 会话库记录 id：存在时主进程以库中参数与密码为准。 */
  sessionId?: string
  deviceId: string
  /** 标签标题（可选；缺省按会话库名称/主机回退）。 */
  title?: string
  protocol: 'telnet' | 'ssh' | 'serial' | 'local'
  host: string
  port: number
  user: string
  password: string
  trustHostKey?: boolean
  allowLegacyAlgorithms?: boolean
  backspace?: 'bs' | 'del'
  sendArrows?: boolean
  charset?: 'utf-8' | 'gbk' | 'big5'
  privateKeyPath?: string
  passphrase?: string
  shell?: string
  cwd?: string
}
