import { useRef, useState } from 'react'
import { T, buttonBase, errorText, fieldHint, inputStyle, labelStyle, primaryButton, sectionTitle } from '../ui/theme.js'

export type Protocol = 'telnet' | 'ssh' | 'serial' | 'local' | 'ftp'

export interface SessionFormValues {
  id?: string
  name: string
  group: string
  protocol: Protocol
  host: string
  port: number
  user: string
  rememberPassword: boolean
  options: { backspace: 'bs' | 'del'; sendArrows: boolean; trustHostKey: boolean; allowLegacy: boolean; charset: 'utf-8' | 'gbk' | 'big5'; privateKeyPath?: string; sftp?: boolean; sftpDir?: string; secure?: boolean }
  /** SSH 私钥口令：仅本次连接使用，不落盘。 */
  passphrase?: string
}

export interface SessionFormProps {
  initial?: Partial<SessionFormValues>
  /** 已有保存的密码（不回显明文，只显示占位）。 */
  hasSavedPassword?: boolean
  /** 系统密钥环是否可用（false 时提示"明文保存"）。 */
  secureStorage?: boolean
  groups?: string[]
  onSave: (values: SessionFormValues, plainPassword: string | null) => Promise<void> | void
  onConnect?: (values: SessionFormValues, plainPassword: string | null) => Promise<void> | void
  onCancel?: () => void
  idPrefix: string
}

export function SessionForm({
  initial,
  hasSavedPassword = false,
  secureStorage = true,
  groups = [],
  onSave,
  onConnect,
  onCancel,
  idPrefix,
}: SessionFormProps): JSX.Element {
  const pid = (n: string): string => `${idPrefix}-${n}`
  const [name, setName] = useState(initial?.name ?? '')
  const [group, setGroup] = useState(initial?.group ?? '')
  const [protocol, setProtocol] = useState<Protocol>(initial?.protocol ?? 'telnet')
  const [host, setHost] = useState(initial?.host ?? '')
  const [port, setPort] = useState(String(initial?.port ?? 31018))
  const [user, setUser] = useState(initial?.user ?? '')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(initial?.rememberPassword ?? true)
  const [clearSaved, setClearSaved] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [warnings, setWarnings] = useState<string[]>([])
  const [busy, setBusy] = useState<'save' | 'connect' | undefined>()
  const [trustHostKey, setTrustHostKey] = useState(initial?.options?.trustHostKey ?? false)
  const [allowLegacy, setAllowLegacy] = useState(initial?.options?.allowLegacy ?? false)
  const [backspace, setBackspace] = useState<'bs' | 'del'>(initial?.options?.backspace ?? 'bs')
  const [sendArrows, setSendArrows] = useState<boolean>(initial?.options?.sendArrows ?? true)
  const [charset, setCharset] = useState<'utf-8' | 'gbk' | 'big5'>(initial?.options?.charset ?? 'utf-8')
  const [privateKeyPath, setPrivateKeyPath] = useState(initial?.options?.privateKeyPath ?? '')
  const [sftp, setSftp] = useState(initial?.options?.sftp ?? true)
  const [sftpDir, setSftpDir] = useState(initial?.options?.sftpDir ?? '')
  const [secure, setSecure] = useState(initial?.options?.secure ?? false)
  const [passphrase, setPassphrase] = useState('')
  const [advanced, setAdvanced] = useState(false)
  const [probe, setProbe] = useState<{ state: 'idle' | 'ok' | 'fail'; text: string }>({ state: 'idle', text: '' })
  const [diagnosis, setDiagnosis] = useState<Array<{ port: number; ok: boolean; service?: 'ssh' | 'telnet' | 'unknown'; current?: boolean }> | undefined>()

  async function testPort(): Promise<void> {
    if (!validate()) return
    const r = await window.coterm?.probe(host.trim(), Number(port))
    setProbe(r === undefined ? { state: 'fail', text: '无法探测' } : r.ok ? { state: 'ok', text: `可达（${r.ms}ms）` } : { state: 'fail', text: r.message })
  }

  async function diagnose(): Promise<void> {
    if (host.trim() === '') {
      setErrors({ ...errors, host: '先填主机地址' })
      return
    }
    const list = await window.coterm?.diagnose(host.trim(), Number(port))
    setDiagnosis(list ?? [])
  }
  const DEFAULT_PORT: Record<Protocol, string> = { telnet: '31018', ssh: '22', serial: '9600', local: '0', ftp: '21' }
  // 每种协议各自记住端口：编辑 ssh:2222 时切到 telnet，应给 telnet 自己的端口，而不是把 2222 带过去。
  const startProtocol: Protocol = initial?.protocol ?? 'telnet'
  const portsRef = useRef<Record<Protocol, string>>({
    telnet: startProtocol === 'telnet' ? String(initial?.port ?? DEFAULT_PORT.telnet) : DEFAULT_PORT.telnet,
    ssh: startProtocol === 'ssh' ? String(initial?.port ?? DEFAULT_PORT.ssh) : DEFAULT_PORT.ssh,
    serial: startProtocol === 'serial' ? String(initial?.port ?? DEFAULT_PORT.serial) : DEFAULT_PORT.serial,
    local: startProtocol === 'local' ? String(initial?.port ?? DEFAULT_PORT.local) : DEFAULT_PORT.local,
    ftp: startProtocol === 'ftp' ? String(initial?.port ?? DEFAULT_PORT.ftp) : DEFAULT_PORT.ftp,
  })

  function changeProtocol(next: Protocol): void {
    if (next === protocol) return
    portsRef.current[protocol] = port
    setProtocol(next)
    setPort(portsRef.current[next] === '' ? DEFAULT_PORT[next] : portsRef.current[next])
  }

  const mismatch = (() => {
    if (protocol === 'serial') return ''
    const p = Number(port)
    if (protocol === 'ssh' && [23, 31018, 2323].includes(p)) return `${p} 通常是 telnet 端口，选 ssh 可能连不上`
    if (protocol === 'telnet' && p === 22) return '22 通常是 ssh 端口，选 telnet 可能连不上'
    return ''
  })()

  function values(): SessionFormValues {
    return {
      ...(initial?.id === undefined ? {} : { id: initial.id }),
      name: name.trim(),
      group: group.trim(),
      protocol,
      host: host.trim(),
      port: Number(port),
      user: user.trim(),
      rememberPassword: remember,
      options: {
        backspace,
        sendArrows,
        trustHostKey,
        allowLegacy,
        charset,
        ...(privateKeyPath.trim() === '' ? {} : { privateKeyPath: privateKeyPath.trim() }),
        sftp,
        ...(sftpDir.trim() === '' ? {} : { sftpDir: sftpDir.trim() }),
        ...(protocol === 'ftp' ? { secure } : {}),
      },
      ...(passphrase === '' ? {} : { passphrase }),
    }
  }

  function validate(): boolean {
    const e: Record<string, string> = {}
    if (protocol === 'local') {
      setErrors({})
      setWarnings([])
      return true
    }
    if (host.trim() === '') e['host'] = protocol === 'serial' ? '串口设备路径不能为空' : '主机不能为空'
    const p = Number(port)
    if (protocol === 'serial') {
      if (!Number.isInteger(p) || p <= 0) e['port'] = '波特率必须是正整数（如 9600/115200）'
    } else {
      if (!Number.isInteger(p) || p < 1 || p > 65535) e['port'] = '端口必须是 1–65535 的整数'
      if (user.trim() === '') e['user'] = '用户名不能为空'
    }
    setErrors(e)
    setWarnings(mismatch === '' ? [] : [mismatch])
    return Object.keys(e).length === 0
  }

  /** 明文密码：null=清除已保存；''=不修改；其它=新密码。 */
  function passwordToSend(): string | null {
    if (clearSaved) return null
    if (password !== '') return password
    return ''
  }

  async function run(kind: 'save' | 'connect'): Promise<void> {
    if (!validate()) return
    setBusy(kind)
    try {
      if (kind === 'save') await onSave(values(), passwordToSend())
      else if (onConnect !== undefined) await onConnect(values(), passwordToSend())
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void run(onConnect !== undefined ? 'connect' : 'save')
      }}
      style={{ display: 'flex', flexDirection: 'column', gap: T.space.sm }}
    >
      <div style={sectionTitle}>基本</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: T.space.md }}>
        <div>
          <label htmlFor={pid('name')} style={labelStyle}>
            名称
          </label>
          <input id={pid('name')} value={name} onChange={(e) => setName(e.target.value)} placeholder="留空则用主机地址" style={inputStyle} />
        </div>
        <div>
          <label htmlFor={pid('group')} style={labelStyle}>
            分组
          </label>
          <input id={pid('group')} list={pid('groups')} value={group} onChange={(e) => setGroup(e.target.value)} placeholder="如 团队公共仿真环境" style={inputStyle} />
          <datalist id={pid('groups')}>
            {groups.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr 100px', gap: T.space.md }}>
        <div>
          <label htmlFor={pid('proto')} style={labelStyle}>
            协议
          </label>
          <select id={pid('proto')} value={protocol} onChange={(e) => changeProtocol(e.target.value as Protocol)} style={inputStyle}>
            <option value="telnet">telnet</option>
            <option value="ssh">ssh</option>
            <option value="serial">serial（串口/Console）</option>
            <option value="local">local（本地终端）</option>
            <option value="ftp">ftp（FTP/FTPS 文件传输）</option>
          </select>
        </div>
        <div style={{ display: protocol === 'local' ? 'none' : 'block' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 2 }}>
            <label htmlFor={pid('host')} style={labelStyle}>
              {protocol === 'serial' ? '串口设备' : '主机'}
            </label>
            <span aria-hidden="true" style={{ color: T.color.danger, fontSize: T.font.size.sm, paddingBottom: 4 }}>
              *
            </span>
          </div>
          <input id={pid('host')} aria-required="true" value={host} onChange={(e) => setHost(e.target.value)} placeholder={protocol === 'serial' ? '/dev/ttyUSB0' : '10.0.0.1'} style={inputStyle} />
          {errors['host'] !== undefined && <div style={errorText}>{errors['host']}</div>}
        </div>
        <div style={{ display: protocol === 'local' ? 'none' : 'block' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 2 }}>
            <label htmlFor={pid('port')} style={labelStyle}>
              {protocol === 'serial' ? '波特率' : '端口'}
            </label>
            <span aria-hidden="true" style={{ color: T.color.danger, fontSize: T.font.size.sm, paddingBottom: 4 }}>
              *
            </span>
          </div>
          <input id={pid('port')} aria-required="true" value={port} onChange={(e) => setPort(e.target.value)} style={inputStyle} />
          {errors['port'] !== undefined && <div style={errorText}>{errors['port']}</div>}
        </div>
      </div>
      {mismatch !== '' && <div style={{ ...errorText, color: T.color.warn }}>{mismatch}</div>}

      <div style={{ display: protocol === 'local' ? 'none' : 'flex', alignItems: 'center', gap: T.space.sm, flexWrap: 'wrap' }}>
        <button type="button" data-testid="session-test" onClick={() => void testPort()} style={buttonBase}>
          测试连通性
        </button>
        <button type="button" data-testid="session-diagnose" onClick={() => void diagnose()} style={buttonBase}>
          诊断端口
        </button>
        {probe.text !== '' && (
          <span data-testid="session-test-result" style={{ fontSize: T.font.size.xs, color: probe.state === 'ok' ? T.color.success : T.color.danger }}>
            {probe.text}
          </span>
        )}
        {diagnosis !== undefined && (
          <span data-testid="session-diagnose-result" style={{ fontSize: T.font.size.xs, color: T.color.textDim }}>
            {diagnosis.map((d) => `${d.port}${d.ok ? `✓${d.service === undefined || d.service === 'unknown' ? '' : `(${d.service})`}` : '×'}${d.current === true ? '←当前' : ''}`).join('  ')}
          </span>
        )}
      </div>
      {diagnosis !== undefined && (
        <div data-testid="session-advice" style={{ fontSize: T.font.size.xs, color: T.color.textDim, lineHeight: 1.7 }}>
          {(() => {
            const current = diagnosis.find((d) => d.current === true)
            if (current?.ok === true) {
              const svc = current.service
              const protocolMatches = svc === protocol
              return (
                <>
                  <div style={{ color: T.color.success }}>
                    当前端口 {current.port} 可达{svc === undefined || svc === 'unknown' ? '' : `，服务是 ${svc}`}
                    {protocolMatches ? '，与所选协议一致' : '，与所选协议不一致'}。
                  </div>
                  <div>
                    {protocolMatches
                      ? '端口和协议没问题，连不上通常是用户名/密码不对（或设备限制登录来源）。'
                      : `建议把协议改为 ${svc ?? '对应协议'}（端口保持 ${current.port}）。`}
                  </div>
                  {!protocolMatches && (svc === 'ssh' || svc === 'telnet') && (
                    <button
                      type="button"
                      data-testid="session-apply-suggestion"
                      style={{ ...buttonBase, padding: '2px 8px' }}
                      onClick={() => setProtocol(svc)}
                    >
                      改为 {svc}
                    </button>
                  )}
                </>
              )
            }
            const other = diagnosis.find((d) => d.ok === true)
            if (other === undefined) return <span style={{ color: T.color.danger }}>这些端口都不通：确认端口映射/网络是否可达。</span>
            const proto: Protocol = other.service === 'ssh' ? 'ssh' : 'telnet'
            return (
              <>
                <div style={{ color: T.color.warn }}>
                  当前端口 {current?.port ?? Number(port)} 不通；检测到 {other.port} 开放（{other.service ?? '未知服务'}）。
                </div>
                <button
                  type="button"
                  data-testid="session-apply-suggestion"
                  style={{ ...buttonBase, padding: '2px 8px' }}
                  onClick={() => {
                    setProtocol(proto)
                    setPort(String(other.port))
                  }}
                >
                  改用 {proto} + 端口 {other.port}
                </button>
              </>
            )
          })()}
        </div>
      )}

      {protocol === 'ssh' && (
        <>
          <div style={sectionTitle}>SSH</div>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: T.space.sm, fontSize: T.font.size.sm, color: T.color.textDim, lineHeight: 1.6 }}>
            <input
              type="checkbox"
              data-testid="session-trust-hostkey"
              checked={trustHostKey}
              onChange={(e) => setTrustHostKey(e.target.checked)}
              style={{ marginTop: 2 }}
            />
            <span>
              信任该主机的指纹（首次连接必须勾选，否则会以 <code>Host denied</code> 失败）
              <br />
              <span style={{ color: T.color.textFaint }}>和 ssh 命令行的 yes/no 等价；仅对该会话生效。</span>
            </span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: T.space.sm, fontSize: T.font.size.sm, color: T.color.textDim }}>
            <input type="checkbox" data-testid="session-legacy" checked={allowLegacy} onChange={(e) => setAllowLegacy(e.target.checked)} />
            允许老算法（老设备只支持 ssh-rsa / group1-sha1 / 3des-cbc）
          </label>
        </>
      )}

      {protocol === 'ssh' && (
        <>
          <div style={sectionTitle}>文件传输（SFTP）</div>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: T.space.sm, fontSize: T.font.size.sm, color: T.color.textDim, lineHeight: 1.6 }}>
            <input type="checkbox" data-testid="session-sftp" checked={sftp} onChange={(e) => setSftp(e.target.checked)} style={{ marginTop: 2 }} />
            <span>
              连接后可浏览远端文件（点窗格「文件」打开文件面板，可上传/下载/管理）
              <br />
              <span style={{ color: T.color.textFaint }}>SFTP 复用该 SSH 连接，无需额外配置。</span>
            </span>
          </label>
          <div>
            <label htmlFor={pid('sftpdir')} style={labelStyle}>
              默认远端目录（可选）
            </label>
            <input id={pid('sftpdir')} data-testid="session-sftpdir" value={sftpDir} onChange={(e) => setSftpDir(e.target.value)} placeholder="如 /var/log（留空=登录目录）" style={inputStyle} />
          </div>
        </>
      )}

      {protocol === 'ftp' && (
        <>
          <div style={sectionTitle}>文件传输（FTP）</div>
          <div style={{ fontSize: T.font.size.sm, color: T.color.textDim, lineHeight: 1.6 }}>
            连接后打开文件浏览器（无终端），可上传/下载/管理远端文件。
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: T.space.sm, fontSize: T.font.size.sm, color: T.color.textDim }}>
            <input type="checkbox" data-testid="session-ftps" checked={secure} onChange={(e) => setSecure(e.target.checked)} />
            加密 FTPS（显式 TLS）
          </label>
        </>
      )}

      {protocol === 'local' && (
        <div style={{ fontSize: T.font.size.sm, color: T.color.textDim, lineHeight: 1.6 }}>
          本地终端：将启动本机 shell（$SHELL，默认 /bin/bash），无需主机与认证。
        </div>
      )}
      {protocol !== 'local' && (
        <>
      <div style={sectionTitle}>认证</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: T.space.md }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 2 }}>
            <label htmlFor={pid('user')} style={labelStyle}>
              用户名
            </label>
            <span aria-hidden="true" style={{ color: T.color.danger, fontSize: T.font.size.sm, paddingBottom: 4 }}>
              *
            </span>
          </div>
          <input id={pid('user')} aria-required="true" value={user} onChange={(e) => setUser(e.target.value)} style={inputStyle} autoComplete="username" />
          {errors['user'] !== undefined && <div style={errorText}>{errors['user']}</div>}
        </div>
        <div>
          <label htmlFor={pid('pass')} style={labelStyle}>
            密码
          </label>
          <div style={{ display: 'flex', gap: T.space.xs }}>
            <input
              id={pid('pass')}
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value)
                setClearSaved(false)
              }}
              placeholder={hasSavedPassword && !clearSaved ? '已保存（留空则不修改）' : ''}
              style={inputStyle}
              autoComplete="current-password"
            />
            <button type="button" onClick={() => setShowPassword((v) => !v)} style={{ ...buttonBase, whiteSpace: 'nowrap' }} aria-label={showPassword ? '隐藏明文' : '显示明文'}>
              {showPassword ? '隐藏' : '显示'}
            </button>
          </div>
        </div>
      </div>

      <label style={{ display: 'flex', alignItems: 'center', gap: T.space.sm, fontSize: T.font.size.sm, color: T.color.textDim }}>
        <input type="checkbox" data-testid="session-remember" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
        记住密码（下次双击直接连接）
      </label>
      {remember && password === '' && !hasSavedPassword && (
        <div style={{ ...errorText, color: T.color.warn }}>勾选了「记住密码」但没有输入密码：保存后仍会要求输入。</div>
      )}
      {remember && !secureStorage && (
        <div style={{ ...errorText, color: T.color.warn }}>系统未提供密钥环，密码将以明文保存在本机配置文件，请注意风险</div>
      )}
      {hasSavedPassword && (
        <label style={{ display: 'flex', alignItems: 'center', gap: T.space.sm, fontSize: T.font.size.sm, color: T.color.textDim }}>
          <input type="checkbox" data-testid="session-clear-password" checked={clearSaved} onChange={(e) => setClearSaved(e.target.checked)} />
          清除已保存的密码
        </label>
      )}
        </>
      )}
      {warnings.length > 0 && warnings.map((w) => <div key={w} style={{ ...errorText, color: T.color.warn }}>{w}</div>)}

      <div>
        <button
          type="button"
          onClick={() => setAdvanced((v) => !v)}
          style={{ ...buttonBase, background: 'transparent', border: 'none', color: T.color.textDim, padding: 0, fontSize: T.font.size.sm }}
        >
          {advanced ? '▾' : '▸'} 高级选项
        </button>
        {advanced && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: T.space.md, marginTop: T.space.sm }}>
            <div>
              <label htmlFor={pid('bs')} style={labelStyle}>
                退格键
              </label>
              <select id={pid('bs')} data-testid="session-backspace" value={backspace} onChange={(e) => setBackspace(e.target.value as 'bs' | 'del')} style={inputStyle}>
                <option value="bs">BS (0x08) —— 路由器/VRP 常用</option>
                <option value="del">DEL (0x7f) —— Linux 常用</option>
              </select>
            </div>
            <label style={{ display: 'flex', gap: T.space.sm, alignItems: 'center', marginTop: 22, fontSize: T.font.size.sm, color: T.color.textDim }}>
              <input type="checkbox" data-testid="session-send-arrows" checked={sendArrows} onChange={(e) => setSendArrows(e.target.checked)} />
              发送方向键（↑/↓ 调历史）
            </label>
            <div>
              <label htmlFor={pid('charset')} style={labelStyle}>
                字符集
              </label>
              <select id={pid('charset')} data-testid="session-charset" value={charset} onChange={(e) => setCharset(e.target.value as 'utf-8' | 'gbk' | 'big5')} style={inputStyle}>
                <option value="utf-8">UTF-8（默认）</option>
                <option value="gbk">GBK（ZTE/华为老设备）</option>
                <option value="big5">Big5（繁体）</option>
              </select>
            </div>
            {protocol === 'ssh' && (
              <>
                <div>
                  <label htmlFor={pid('keypath')} style={labelStyle}>
                    SSH 私钥路径（可选，优先于密码）
                  </label>
                  <input id={pid('keypath')} data-testid="session-keypath" value={privateKeyPath} placeholder="~/.ssh/id_ed25519" onChange={(e) => setPrivateKeyPath(e.target.value)} style={inputStyle} />
                </div>
                <div>
                  <label htmlFor={pid('passphrase')} style={labelStyle}>
                    私钥口令（可选，不保存）
                  </label>
                  <input id={pid('passphrase')} type="password" data-testid="session-passphrase" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} style={inputStyle} />
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: T.space.sm, paddingTop: T.space.sm, marginTop: T.space.xs, borderTop: `1px solid ${T.color.border}`, position: 'sticky', bottom: 0, background: T.color.panel, zIndex: 1 }}>
        {onCancel !== undefined && (
          <button type="button" data-testid="session-cancel" onClick={onCancel} style={buttonBase}>
            取消
          </button>
        )}
        <button type="button" data-testid="session-save" onClick={() => void run('save')} style={buttonBase} disabled={busy !== undefined}>
          {busy === 'save' ? '保存中…' : '保存'}
        </button>
        {onConnect !== undefined && (
          <button type="submit" style={{ ...primaryButton, opacity: busy === undefined ? 1 : 0.6 }} disabled={busy !== undefined}>
            {busy === 'connect' ? '连接中…' : '保存并连接'}
          </button>
        )}
      </div>
      {fieldHint !== undefined && null}
    </form>
  )
}
