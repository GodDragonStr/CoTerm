import { createHash } from 'node:crypto'
import { Client, type ConnectConfig, type ClientChannel, type SFTPWrapper } from 'ssh2'
import type { EventBus } from '@coterm/core/obs/events'
import type { CotermError, TransportState } from '@coterm/core/transcript/types'
import { IdleWatchdog } from '@coterm/core/net/watchdog'

export interface SshCredentials {
  user: string
  password?: string
  privateKey?: Buffer | string
  passphrase?: string
}

export interface SshConnectOptions {
  host: string
  port: number
  credentials: SshCredentials
  timeoutMs?: number
  /** 首次连接必须由人工确认指纹；返回 false 即拒连（绝不静默信任）。 */
  acceptHostKey?: (info: { fingerprint: string; host: string; port: number }) => boolean | Promise<boolean>
  /** 简化路径：用户已勾选"信任该主机"。等价于 acceptHostKey 恒返回 true。 */
  trustHostKey?: boolean
}

export interface SshTransportOptions {
  bus: EventBus
  /** 显式开启老算法白名单：只认 ssh-rsa / group1-sha1 的老设备靠它才连得上。 */
  allowLegacyAlgorithms?: boolean
  idleMs?: number
  sessionId?: string
  clock?: () => number
}

/** 老设备（ZTE/Huawei/Cisco 旧款）常用、但 OpenSSH 新版本默认关闭的算法。 */
export const LEGACY_ALGORITHMS = {
  kex: ['diffie-hellman-group1-sha1', 'diffie-hellman-group14-sha1', 'diffie-hellman-group-exchange-sha1'],
  cipher: ['aes128-cbc', '3des-cbc', 'aes192-cbc', 'aes256-cbc'],
  serverHostKey: ['ssh-rsa', 'ssh-dss'],
} as const

/** 文件条目（远端/本地通用）。 */
export interface FileEntry {
  name: string
  path: string
  type: 'file' | 'dir' | 'link'
  size: number
  mtime: number
}

/** 协议无关的文件传输会话（SFTP/FTP 都实现它）。 */
export interface SftpSession {
  list(dir: string): Promise<FileEntry[]>
  stat(path: string): Promise<FileEntry>
  readFile(path: string): Promise<Buffer>
  writeFile(path: string, data: Buffer): Promise<void>
  download(remote: string, local: string, onProgress?: (transferred: number, total: number) => void): Promise<void>
  upload(local: string, remote: string, onProgress?: (transferred: number, total: number) => void): Promise<void>
  remove(path: string): Promise<void>
  mkdir(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  close(): void
}

/**
 * SSH 传输（spec R3）。
 *
 * 三个关键点：
 * 1. **老算法必须可选开启**——否则只支持 `diffie-hellman-group1-sha1` / `ssh-rsa` 的设备直接握手失败；
 * 2. **主机指纹必须人工确认**——首次连接展示指纹，变更时阻断（不学 ssh 的 `StrictHostKeyChecking=no`）；
 * 3. 数据通路与 telnet 保持一致（`onData` / `onState` / `write` / `resize`），上层无需区分协议。
 */
export class SshTransport {
  private readonly o: SshTransportOptions
  private client: Client | undefined
  private stream: ClientChannel | undefined
  private state: TransportState = 'closed'
  private readonly dataCbs = new Set<(chunk: Buffer) => void>()
  private readonly stateCbs = new Set<(s: TransportState, err?: CotermError) => void>()
  private readonly staleCbs = new Set<(idleMs: number) => void>()
  private watchdog: IdleWatchdog | undefined
  private watchdogTimer: ReturnType<typeof setInterval> | undefined
  private cols = 80
  private rows = 24

  constructor(o: SshTransportOptions) {
    this.o = o
  }

  onData(cb: (chunk: Buffer) => void): () => void {
    this.dataCbs.add(cb)
    return () => {
      this.dataCbs.delete(cb)
    }
  }

  onState(cb: (s: TransportState, err?: CotermError) => void): () => void {
    this.stateCbs.add(cb)
    return () => {
      this.stateCbs.delete(cb)
    }
  }

  onStale(cb: (idleMs: number) => void): () => void {
    this.staleCbs.add(cb)
    return () => {
      this.staleCbs.delete(cb)
    }
  }

  async connect(o: SshConnectOptions): Promise<void> {
    this.emit('connecting')
    const algorithms = this.o.allowLegacyAlgorithms === true ? LEGACY_ALGORITHMS : undefined

    const client = new Client()
    this.client = client

    // 常驻 error 监听：SSH 握手/会话期间任何错误（含底层 socket ECONNRESET、
    // keepalive 超时等）都必须被接管，否则 EventEmitter 无监听 → Node 抛未捕获 → Electron 崩溃框。
    let connectReject: ((err: Error) => void) | undefined
    client.on('error', (err) => {
      const message = /authentication/i.test(err.message) ? `auth failed: ${err.message}` : err.message
      connectReject?.(new Error(message))
      connectReject = undefined
      this.emit('error', { code: 'E_SSH', message })
    })
    client.on('close', () => this.emit('closed'))

    await new Promise<void>((resolve, reject) => {
      const config: ConnectConfig = {
        host: o.host,
        port: o.port,
        username: o.credentials.user,
        readyTimeout: o.timeoutMs ?? 15_000,
        ...(o.credentials.password === undefined ? {} : { password: o.credentials.password }),
        ...(o.credentials.privateKey === undefined ? {} : { privateKey: o.credentials.privateKey }),
        ...(o.credentials.passphrase === undefined ? {} : { passphrase: o.credentials.passphrase }),
        ...(algorithms === undefined
          ? {}
          : {
              algorithms: {
                kex: [...algorithms.kex],
                cipher: [...algorithms.cipher],
                serverHostKey: [...algorithms.serverHostKey],
              },
            }),
        hostVerifier: (key: Buffer) => {
          const fingerprint = `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`
          const verifier = o.acceptHostKey
          const decision = verifier === undefined ? o.trustHostKey === true : verifier({ fingerprint, host: o.host, port: o.port })
          if (decision === false) {
            // 指纹未确认：主动断开并让 connect 拒绝，绝不静默信任
            reject(new Error(`host key rejected: ${fingerprint}`))
            client.end()
            return false
          }
          return true
        },
      }

      connectReject = (err) => reject(err)
      client.once('ready', () => {
        connectReject = undefined
        // 不能启用 ssh2 应用层 keepalive：ZXR10 M6000 等设备不回复 keepalive@openssh.com，
        // ssh2 会在 4 个间隔（60s）后误判 Keepalive timeout 并掐断正常会话。
        // 改用内核 TCP keepalive 探测半开连接，不依赖设备回复 SSH 全局请求。
        const sock = (client as unknown as { _sock?: { setKeepAlive?: (enable: boolean, initialDelay?: number) => void } })._sock
        sock?.setKeepAlive?.(true, 30_000)
        resolve()
      })
      client.connect(config)
    })

    this.emit('authenticating')
    await new Promise<void>((resolve, reject) => {
      client.shell({ term: 'xterm-256color', cols: this.cols, rows: this.rows }, (err, stream) => {
        if (err) {
          reject(err)
          return
        }
        this.stream = stream
        stream.on('data', (chunk: Buffer) => {
          this.watchdog?.noteActivity()
          for (const cb of this.dataCbs) cb(chunk)
        })
        // 通道级错误（会话中途断开）同样要接管，不能让它冒泡成未捕获异常
        stream.on('error', (e: Error) => this.emit('error', { code: 'E_SSH_STREAM', message: e.message }))
        stream.on('close', () => this.emit('closed'))
        resolve()
      })
    })

    this.emit('ready')
    this.startWatchdog()
  }

  /** 在已连接的 SSH 会话上开启 SFTP 子系统（复用同一条 SSH 连接）。 */
  async openSftp(): Promise<SftpSession> {
    const client = this.client
    if (client === undefined) throw new Error('SSH 未连接，无法开启 SFTP')
    return new Promise<SftpSession>((resolve, reject) => {
      client.sftp((err, sftp) => {
        if (err) {
          reject(new Error(`开启 SFTP 失败：${err.message}`))
          return
        }
        resolve(wrapSftp(sftp))
      })
    })
  }

  write(data: string): void {
    this.stream?.write(data)
  }

  /** 渲染层背压流控：暂停/恢复 SSH 通道读取，避免海量输出淹没 UI。 */
  setPaused(paused: boolean): void {
    if (paused) this.stream?.pause()
    else this.stream?.resume()
  }

  resize(cols: number, rows: number): void {
    this.cols = cols
    this.rows = rows
    // SSH 支持真正的窗口协商（telnet 老设备不支持，靠 width 命令兜底）
    this.stream?.setWindow(rows, cols, 0, 0)
  }

  markCommandSent(): void {
    this.watchdog?.notePendingCommand()
  }

  markCommandDone(): void {
    this.watchdog?.noteCommandDone()
  }

  async dispose(): Promise<void> {
    if (this.watchdogTimer !== undefined) clearInterval(this.watchdogTimer)
    this.watchdogTimer = undefined
    this.watchdog?.stop()
    this.stream?.end()
    this.stream = undefined
    this.client?.end()
    this.client = undefined
    this.emit('closed')
  }

  private startWatchdog(): void {
    const idleMs = this.o.idleMs ?? 90_000
    this.watchdog = new IdleWatchdog({
      idleMs,
      clock: this.o.clock,
      onStale: (ms) => {
        const sid = this.o.sessionId ?? ''
        this.o.bus.emit({ type: 'transport.suspectStale', traceId: sid === '' ? 'session' : sid, sessionId: sid, idleMs: ms })
        for (const cb of this.staleCbs) cb(ms)
      },
    })
    this.watchdogTimer = setInterval(() => this.watchdog?.tick(), Math.min(5000, idleMs))
    this.watchdogTimer.unref?.()
  }

  private emit(s: TransportState, err?: CotermError): void {
    this.state = s
    const sid = this.o.sessionId ?? ''
    this.o.bus.emit({ type: 'transport.state', traceId: sid === '' ? 'session' : sid, sessionId: sid, state: s })
    if (s === 'error' && err !== undefined) {
      this.o.bus.emit({ type: 'transport.error', traceId: sid === '' ? 'session' : sid, sessionId: sid, code: err.code, message: err.message })
    }
    for (const cb of this.stateCbs) cb(s, err)
  }

  get currentState(): TransportState {
    return this.state
  }
}

function wrapSftp(sftp: SFTPWrapper): SftpSession {
  const join = (dir: string, name: string): string => (dir === '/' ? `/${name}` : `${dir.replace(/\/+$/, '')}/${name}`)
  return {
    list(dir: string): Promise<FileEntry[]> {
      return new Promise((resolve, reject) => {
        sftp.readdir(dir, (err, list) => {
          if (err) {
            reject(err)
            return
          }
          resolve(
            list.map((e) => ({
              name: e.filename,
              path: join(dir, e.filename),
              type: e.attrs.isDirectory() ? 'dir' : e.attrs.isSymbolicLink() ? 'link' : 'file',
              size: e.attrs.size,
              mtime: e.attrs.mtime * 1000,
            })),
          )
        })
      })
    },
    stat(p: string): Promise<FileEntry> {
      return new Promise((resolve, reject) => {
        sftp.stat(p, (err, s) => {
          if (err) {
            reject(err)
            return
          }
          resolve({ name: p.split('/').pop() ?? p, path: p, type: s.isDirectory() ? 'dir' : s.isSymbolicLink() ? 'link' : 'file', size: s.size, mtime: s.mtime * 1000 })
        })
      })
    },
    readFile(p: string): Promise<Buffer> {
      return new Promise((resolve, reject) => sftp.readFile(p, (err, data) => (err ? reject(err) : resolve(data))))
    },
    writeFile(p: string, data: Buffer): Promise<void> {
      return new Promise((resolve, reject) => sftp.writeFile(p, data, (err) => (err ? reject(err) : resolve())))
    },
    download(remote: string, local: string, onProgress?: (transferred: number, total: number) => void): Promise<void> {
      return new Promise((resolve, reject) =>
        sftp.fastGet(
          remote,
          local,
          onProgress === undefined ? {} : { step: (transferred: number, _chunk: number, total: number) => onProgress(transferred, total) },
          (err) => (err ? reject(err) : resolve()),
        ),
      )
    },
    upload(local: string, remote: string, onProgress?: (transferred: number, total: number) => void): Promise<void> {
      return new Promise((resolve, reject) =>
        sftp.fastPut(
          local,
          remote,
          onProgress === undefined ? {} : { step: (transferred: number, _chunk: number, total: number) => onProgress(transferred, total) },
          (err) => (err ? reject(err) : resolve()),
        ),
      )
    },
    remove(p: string): Promise<void> {
      return new Promise((resolve, reject) => sftp.unlink(p, (err) => (err ? reject(err) : resolve())))
    },
    mkdir(p: string): Promise<void> {
      return new Promise((resolve, reject) => sftp.mkdir(p, (err) => (err ? reject(err) : resolve())))
    },
    rename(from: string, to: string): Promise<void> {
      return new Promise((resolve, reject) => sftp.rename(from, to, (err) => (err ? reject(err) : resolve())))
    },
    close(): void {
      sftp.end()
    },
  }
}
