import { useRef, useState } from 'react'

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
  options: { backspace: 'bs' | 'del'; sendArrows: boolean; trustHostKey: boolean; allowLegacy: boolean; charset: 'utf-8' | 'gbk' | 'big5'; privateKeyPath?: string; sftp?: boolean; sftpDir?: string; secure?: boolean; localShell?: string; localCwd?: string }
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

interface FieldProps {
  label: string
  htmlFor?: string
  required?: boolean
  error?: string
  hint?: string
  children: React.ReactNode
}

function Field({ label, htmlFor, required = false, error, hint, children }: FieldProps): JSX.Element {
  return (
    <div className="ct-field">
      <div className="ct-field-label-row">
        {htmlFor === undefined ? (
          <span className="ct-field-label">{label}</span>
        ) : (
          <label htmlFor={htmlFor} className="ct-field-label">
            {label}
          </label>
        )}
        {required && (
          <span aria-hidden="true" className="ct-field-req">
            *
          </span>
        )}
      </div>
      {children}
      {error !== undefined && <div className="ct-field-error">{error}</div>}
      {hint !== undefined && <div className="ct-field-hint">{hint}</div>}
    </div>
  )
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
  const [localShell, setLocalShell] = useState(initial?.options?.localShell ?? '')
  const [localCwd, setLocalCwd] = useState(initial?.options?.localCwd ?? '')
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
      setErrors((current) => ({ ...current, host: '请先填写主机' }))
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
    if (protocol === 'ssh' && [23, 31018, 2323].includes(p)) return `${p} 通常是 Telnet 端口，当前协议为 SSH`
    if (protocol === 'telnet' && p === 22) return '22 通常是 SSH 端口，当前协议为 Telnet'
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
        ...(protocol === 'local' && localShell.trim() !== '' ? { localShell: localShell.trim() } : {}),
        ...(protocol === 'local' && localCwd.trim() !== '' ? { localCwd: localCwd.trim() } : {}),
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
    if (host.trim() === '') e['host'] = protocol === 'serial' ? '请填写串口设备路径' : '请填写主机地址'
    const p = Number(port)
    if (protocol === 'serial') {
      if (!Number.isInteger(p) || p <= 0) e['port'] = '请输入正整数，如 9600 或 115200'
    } else {
      if (!Number.isInteger(p) || p < 1 || p > 65535) e['port'] = '端口范围为 1–65535'
      if (user.trim() === '') e['user'] = '请填写用户名'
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

  const showAuth = protocol === 'telnet' || protocol === 'ssh' || protocol === 'ftp'
  const showNetworkTools = protocol === 'telnet' || protocol === 'ssh' || protocol === 'ftp'

  return (
    <form
      className="ct-session-form"
      onSubmit={(e) => {
        e.preventDefault()
        void run(onConnect !== undefined ? 'connect' : 'save')
      }}
      style={{ display: 'flex', flexDirection: 'column', gap: 0 }}
    >
      <section className="ct-form-section">
        <div className="ct-form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <Field label="名称" htmlFor={pid('name')}>
            <input
              id={pid('name')}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={protocol === 'local' ? '默认：本地终端' : '默认：主机地址'}
              className="ct-form-input"
            />
          </Field>
          <Field label="分组" htmlFor={pid('group')}>
            <input
              id={pid('group')}
              list={pid('groups')}
              value={group}
              onChange={(e) => setGroup(e.target.value)}
              placeholder="选择或输入分组"
              className="ct-form-input"
            />
            <datalist id={pid('groups')}>
              {groups.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </Field>
        </div>
      </section>

      <section className="ct-form-section">
        <div className="ct-form-grid" style={{ gridTemplateColumns: protocol === 'local' ? '1fr' : '150px minmax(0, 1fr) 96px' }}>
          <Field label="协议" htmlFor={pid('proto')}>
            <select id={pid('proto')} value={protocol} onChange={(e) => changeProtocol(e.target.value as Protocol)} className="ct-form-select">
              <option value="telnet">Telnet</option>
              <option value="ssh">SSH</option>
              <option value="serial">Serial（串口 / Console）</option>
              <option value="local">本地终端</option>
              <option value="ftp">FTP / FTPS</option>
            </select>
          </Field>
          {protocol !== 'local' && (
            <Field label={protocol === 'serial' ? '串口设备' : '主机'} htmlFor={pid('host')} required error={errors['host']}>
              <input
                id={pid('host')}
                aria-required="true"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder={protocol === 'serial' ? '/dev/ttyUSB0' : '10.0.0.1'}
                className="ct-form-input"
              />
            </Field>
          )}
          {protocol !== 'local' && (
            <Field label={protocol === 'serial' ? '波特率' : '端口'} htmlFor={pid('port')} required error={errors['port']}>
              <input
                id={pid('port')}
                aria-required="true"
                value={port}
                onChange={(e) => setPort(e.target.value)}
                className="ct-form-input"
              />
            </Field>
          )}
        </div>

        {showNetworkTools && (
          <div className="ct-form-tools">
            <button type="button" data-testid="session-test" onClick={() => void testPort()} className="ct-form-btn">
              测试连通性
            </button>
            <button type="button" data-testid="session-diagnose" onClick={() => void diagnose()} className="ct-form-btn">
              诊断端口
            </button>
            {probe.text !== '' && (
              <span data-testid="session-test-result" className={`ct-form-chip ${probe.state === 'ok' ? 'is-ok' : 'is-fail'}`}>
                {probe.text}
              </span>
            )}
            {diagnosis !== undefined && (
              <span data-testid="session-diagnose-result" style={{ fontSize: 11, color: 'var(--ct-text-faint)', marginLeft: 'auto' }}>
                {diagnosis.map((d) => `${d.port}${d.ok ? `✓${d.service === undefined || d.service === 'unknown' ? '' : `(${d.service})`}` : '×'}${d.current === true ? '←当前' : ''}`).join('  ')}
              </span>
            )}
          </div>
        )}

        {mismatch !== '' && <div className="ct-form-callout is-warn">{mismatch}</div>}

        {diagnosis !== undefined && (
          <div
            data-testid="session-advice"
            className={`ct-form-callout ${
              diagnosis.find((d) => d.current === true)?.ok === true ? 'is-ok' : diagnosis.some((d) => d.ok) ? 'is-warn' : 'is-danger'
            }`}
          >
            {(() => {
              const current = diagnosis.find((d) => d.current === true)
              if (current?.ok === true) {
                const svc = current.service
                const protocolMatches = svc === protocol
                return (
                  <>
                    <div>
                      端口 {current.port} 可达{svc === undefined || svc === 'unknown' ? '' : `，检测到 ${svc} 服务`}，
                      {protocolMatches ? '与所选协议一致。' : '与所选协议不一致。'}
                    </div>
                    {!protocolMatches && (svc === 'ssh' || svc === 'telnet') && (
                      <button
                        type="button"
                        data-testid="session-apply-suggestion"
                        className="ct-form-btn"
                        style={{ marginTop: 8 }}
                        onClick={() => setProtocol(svc)}
                      >
                        改为 {svc}
                      </button>
                    )}
                  </>
                )
              }
              const other = diagnosis.find((d) => d.ok === true)
              if (other === undefined) return <div>检测的常用端口均不可达。</div>
              const proto: Protocol = other.service === 'ssh' ? 'ssh' : 'telnet'
              return (
                <>
                  <div>
                    当前端口 {current?.port ?? Number(port)} 不可达；{other.port} 端口开放（{other.service ?? '未知服务'}）。
                  </div>
                  <button
                    type="button"
                    data-testid="session-apply-suggestion"
                    className="ct-form-btn"
                    style={{ marginTop: 8 }}
                    onClick={() => {
                      setProtocol(proto)
                      setPort(String(other.port))
                    }}
                  >
                    改用 {proto} · 端口 {other.port}
                  </button>
                </>
              )
            })()}
          </div>
        )}
      </section>

      {protocol === 'ssh' && (
        <section className="ct-form-section">
          <div className="ct-form-section-title">SSH</div>
          <div className="ct-form-panel">
            <label className="ct-form-check">
              <input
                type="checkbox"
                data-testid="session-trust-hostkey"
                checked={trustHostKey}
                onChange={(e) => setTrustHostKey(e.target.checked)}
              />
              <span>
                <strong>信任主机密钥</strong>
                <span className="ct-form-check-desc">关闭时拒绝未确认的 SSH 主机密钥。</span>
              </span>
            </label>
            <label className="ct-form-check">
              <input type="checkbox" data-testid="session-legacy" checked={allowLegacy} onChange={(e) => setAllowLegacy(e.target.checked)} />
              <span>
                <strong>兼容旧算法</strong>
                <span className="ct-form-check-desc">允许 ssh-rsa、group1-sha1 与 3des-cbc。</span>
              </span>
            </label>
          </div>
        </section>
      )}

      {protocol === 'ssh' && (
        <section className="ct-form-section">
          <div className="ct-form-section-title">文件传输</div>
          <div className="ct-form-panel">
            <label className="ct-form-check">
              <input type="checkbox" data-testid="session-sftp" checked={sftp} onChange={(e) => setSftp(e.target.checked)} />
              <span>
                <strong>启用 SFTP 文件面板</strong>
                <span className="ct-form-check-desc">复用当前 SSH 会话浏览与传输文件。</span>
              </span>
            </label>
            {sftp && (
              <Field label="默认远端目录" htmlFor={pid('sftpdir')} hint="留空使用登录目录">
                <input
                  id={pid('sftpdir')}
                  data-testid="session-sftpdir"
                  value={sftpDir}
                  onChange={(e) => setSftpDir(e.target.value)}
                  placeholder="/var/log"
                  className="ct-form-input"
                />
              </Field>
            )}
          </div>
        </section>
      )}

      {protocol === 'ftp' && (
        <section className="ct-form-section">
          <div className="ct-form-section-title">文件传输</div>
          <div className="ct-form-panel">
            <label className="ct-form-check">
              <input type="checkbox" data-testid="session-ftps" checked={secure} onChange={(e) => setSecure(e.target.checked)} />
              <span>
                <strong>使用 FTPS（显式 TLS）</strong>
                <span className="ct-form-check-desc">连接后直接进入文件浏览器，不打开终端。</span>
              </span>
            </label>
          </div>
        </section>
      )}

      {protocol === 'local' && (
        <section className="ct-form-section">
          <div className="ct-form-section-title">本地终端</div>
          <div className="ct-form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <Field label="Shell" htmlFor={pid('localshell')} hint="留空自动检测">
              <input
                id={pid('localshell')}
                data-testid="session-local-shell"
                value={localShell}
                onChange={(e) => setLocalShell(e.target.value)}
                placeholder="zsh / bash / sh"
                list={pid('shells')}
                className="ct-form-input"
              />
              <datalist id={pid('shells')}>
                <option value="/usr/bin/zsh" />
                <option value="/bin/bash" />
                <option value="/bin/sh" />
              </datalist>
            </Field>
            <Field label="工作目录" htmlFor={pid('localcwd')} hint="留空使用用户主目录">
              <input
                id={pid('localcwd')}
                data-testid="session-local-cwd"
                value={localCwd}
                onChange={(e) => setLocalCwd(e.target.value)}
                placeholder="~/project"
                className="ct-form-input"
              />
            </Field>
          </div>
        </section>
      )}

      {showAuth && (
        <section className="ct-form-section">
          <div className="ct-form-section-title">认证</div>
          <div className="ct-form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <Field label="用户名" htmlFor={pid('user')} required error={errors['user']}>
              <input
                id={pid('user')}
                aria-required="true"
                value={user}
                onChange={(e) => setUser(e.target.value)}
                className="ct-form-input"
                autoComplete="username"
              />
            </Field>
            <Field label="密码" htmlFor={pid('pass')}>
              <div className="ct-password-row">
                <input
                  id={pid('pass')}
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    setClearSaved(false)
                  }}
                  placeholder={hasSavedPassword && !clearSaved ? '已保存，留空不修改' : ''}
                  className="ct-form-input"
                  autoComplete="current-password"
                />
                <button type="button" onClick={() => setShowPassword((v) => !v)} className="ct-form-btn" aria-label={showPassword ? '隐藏明文' : '显示明文'}>
                  {showPassword ? '隐藏' : '显示'}
                </button>
              </div>
            </Field>
          </div>

          <div className="ct-form-panel">
            <label className="ct-form-check">
              <input type="checkbox" data-testid="session-remember" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              <span>
                <strong>记住密码</strong>
                <span className="ct-form-check-desc">下次连接时自动填入已保存的密码。</span>
              </span>
            </label>
            {hasSavedPassword && (
              <label className="ct-form-check">
                <input type="checkbox" data-testid="session-clear-password" checked={clearSaved} onChange={(e) => setClearSaved(e.target.checked)} />
                <span>清除已保存的密码</span>
              </label>
            )}
          </div>
          {remember && !secureStorage && (
            <div className="ct-form-callout is-danger">当前环境无法使用系统密钥环，密码将以可还原形式保存在本机配置文件中。</div>
          )}
        </section>
      )}

      {warnings.length > 0 &&
        warnings.map((w) => (
          <div key={w} className="ct-form-callout is-warn" style={{ marginTop: 12 }}>
            {w}
          </div>
        ))}

      {protocol !== 'ftp' && (
      <div>
        <button type="button" className="ct-form-advanced-toggle" aria-expanded={advanced} onClick={() => setAdvanced((v) => !v)}>
          <span aria-hidden="true" className="ct-form-advanced-caret">
            {advanced ? '▾' : '▸'}
          </span>
          高级选项
        </button>
        {advanced && (
          <div className="ct-form-advanced">
            <div className="ct-form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
              <Field label="退格键" htmlFor={pid('bs')}>
                <select
                  id={pid('bs')}
                  data-testid="session-backspace"
                  value={backspace}
                  onChange={(e) => setBackspace(e.target.value as 'bs' | 'del')}
                  className="ct-form-select"
                >
                  <option value="bs">BS (0x08) · 路由设备</option>
                  <option value="del">DEL (0x7f) · Linux / Unix</option>
                </select>
              </Field>
              <Field label="字符集" htmlFor={pid('charset')}>
                <select
                  id={pid('charset')}
                  data-testid="session-charset"
                  value={charset}
                  onChange={(e) => setCharset(e.target.value as 'utf-8' | 'gbk' | 'big5')}
                  className="ct-form-select"
                >
                  <option value="utf-8">UTF-8</option>
                  <option value="gbk">GBK</option>
                  <option value="big5">Big5</option>
                </select>
              </Field>
              <Field label="方向键">
                <label className="ct-form-check" style={{ height: 34, alignItems: 'center' }}>
                  <input type="checkbox" data-testid="session-send-arrows" checked={sendArrows} onChange={(e) => setSendArrows(e.target.checked)} />
                  <span>发送 ↑ / ↓</span>
                </label>
              </Field>
              {protocol === 'ssh' && (
                <>
                  <Field label="SSH 私钥路径" htmlFor={pid('keypath')} hint="设置后优先于密码">
                    <input
                      id={pid('keypath')}
                      data-testid="session-keypath"
                      value={privateKeyPath}
                      placeholder="~/.ssh/id_ed25519"
                      onChange={(e) => setPrivateKeyPath(e.target.value)}
                      className="ct-form-input"
                    />
                  </Field>
                  <Field label="私钥口令" htmlFor={pid('passphrase')} hint="仅本次连接使用，不保存">
                    <input
                      id={pid('passphrase')}
                      type="password"
                      data-testid="session-passphrase"
                      value={passphrase}
                      onChange={(e) => setPassphrase(e.target.value)}
                      className="ct-form-input"
                    />
                  </Field>
                </>
              )}
            </div>
          </div>
        )}
      </div>
      )}

      <div className="ct-form-footer">
        {onCancel !== undefined && (
          <button type="button" data-testid="session-cancel" onClick={onCancel} className="ct-form-btn ct-form-btn-ghost">
            取消
          </button>
        )}
        <button type="button" data-testid="session-save" onClick={() => void run('save')} className="ct-form-btn ct-form-btn-save" disabled={busy !== undefined}>
          {busy === 'save' ? '保存中…' : '保存'}
        </button>
        {onConnect !== undefined && (
          <button type="submit" className="ct-form-btn ct-form-btn-primary" disabled={busy !== undefined}>
            {busy === 'connect' ? '连接中…' : '保存并连接'}
          </button>
        )}
      </div>
    </form>
  )
}
