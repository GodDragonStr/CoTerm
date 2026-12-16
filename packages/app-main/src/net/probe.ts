import { createConnection } from 'node:net'

export type ProbeResult =
  | { ok: true; ms: number }
  | { ok: false; reason: 'refused' | 'timeout' | 'dns' | 'error'; message: string }

/**
 * TCP 连通性探测：连接前先确认"这个端口到底有没有服务在听"。
 *
 * 为什么要它：用户看到的 `ECONNREFUSED` 只是结果，真正要告诉他的是
 * "端口错了/协议错了"。探测不发送任何协议数据，不产生登录记录。
 */
export function probeTcp(host: string, port: number, timeoutMs = 3000): Promise<ProbeResult> {
  return new Promise((resolve) => {
    const started = Date.now()
    let settled = false
    const done = (r: ProbeResult): void => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(r)
    }
    const socket = createConnection({ host, port })
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => done({ ok: true, ms: Date.now() - started }))
    socket.once('timeout', () =>
      done({ ok: false, reason: 'timeout', message: `${host}:${port} 连接超时（${timeoutMs}ms 内无响应）` }),
    )
    // 用常驻 on('error')：socket 在 done/destroy 之后仍可能再发一次错误，
    // once 已被消费时会无人接管 → 未捕获异常。settled 守卫保证只生效一次。
    socket.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ECONNREFUSED') {
        done({ ok: false, reason: 'refused', message: `${host}:${port} 没有服务在监听（连接被拒绝）` })
        return
      }
      if (err.code === 'ENOTFOUND' || err.code === 'EAI_AGAIN') {
        done({ ok: false, reason: 'dns', message: `主机名 ${host} 无法解析` })
        return
      }
      done({ ok: false, reason: 'error', message: err.message })
    })
  })
}

export type Service = 'ssh' | 'telnet' | 'unknown'

/**
 * 识别端口上跑的是什么协议：读服务端首包。
 * SSH 会先发 `SSH-2.0-...`；telnet 会先发 IAC 协商字节。
 * 这能直接消除"协议选错"这类最常见的连不上原因。
 */
export function detectService(host: string, port: number, timeoutMs = 1500): Promise<Service> {
  return new Promise((resolve) => {
    let settled = false
    const done = (v: Service): void => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(v)
    }
    const socket = createConnection({ host, port })
    socket.setTimeout(timeoutMs)
    socket.once('data', (buf: Buffer) => {
      const text = buf.toString('latin1')
      if (text.startsWith('SSH-')) return done('ssh')
      if (buf.length > 0 && bob(buf[0] as number) === 255) return done('telnet')
      if (/login|password|username/i.test(text)) return done('telnet')
      done('unknown')
    })
    socket.once('timeout', () => done('unknown'))
    // 常驻 error：与服务端断开/被重置时不留下无人接管的 socket 错误
    socket.on('error', () => done('unknown'))
  })
}

const bob = (v: number): number => v

/** 并发探测一组常见端口，给用户"到底哪个端口是通的"的确定答案。 */
export async function diagnosePorts(
  host: string,
  options: { currentPort?: number; ports?: number[]; timeoutMs?: number } = {},
): Promise<Array<{ port: number; ok: boolean; service?: Service; current?: boolean; message?: string }>> {
  const { currentPort, timeoutMs = 2000 } = options
  // 优先只看"当前端口"：可达就直接下结论，不再罗列无关端口（避免噪声）。
  if (currentPort !== undefined) {
    const r = await probeTcp(host, currentPort, timeoutMs)
    if (r.ok) {
      const service = await detectService(host, currentPort, Math.min(timeoutMs, 1500))
      return [{ port: currentPort, ok: true, service, current: true }]
    }
    // 当前端口不通：再探常见端口，只返回"通的"作为替代建议。
    const base = options.ports ?? [22, 23, 31018, 2323, 31001]
    const others = [...new Set(base)].filter((p) => p !== currentPort)
    const found = await Promise.all(
      others.map(async (port) => {
        const rr = await probeTcp(host, port, timeoutMs)
        if (!rr.ok) return undefined
        const service = await detectService(host, port, Math.min(timeoutMs, 1500))
        return { port, ok: true as const, service }
      }),
    )
    return [
      { port: currentPort, ok: false, current: true, message: r.message },
      ...found.filter((x): x is { port: number; ok: true; service: Service } => x !== undefined),
    ]
  }
  // 纯扫描（无当前端口）：保留原有行为
  const ports = [...new Set(options.ports ?? [22, 23, 31018, 2323, 31001])]
  return Promise.all(
    ports.map(async (port) => {
      const r = await probeTcp(host, port, timeoutMs)
      if (!r.ok) return { port, ok: false, message: r.message }
      const service = await detectService(host, port, Math.min(timeoutMs, 1500))
      return { port, ok: true, service }
    }),
  )
}

export type ConnectFailure = {
  kind: 'refused' | 'timeout' | 'dns' | 'auth' | 'reset' | 'hostkey' | 'unknown'
  /** 给用户看的中文结论。 */
  summary: string
  /** 建议动作。 */
  hint: string
}

/** 把底层错误翻译成"是什么 + 该改哪里"，而不是把 errno 直接甩给用户。 */
export function explainConnectError(err: unknown, target: { host: string; port: number; protocol: string }): ConnectFailure {
  const message = err instanceof Error ? err.message : String(err)
  const lower = message.toLowerCase()
  const where = `${target.host}:${target.port}`

  if (lower.includes('econnrefused')) {
    return {
      kind: 'refused',
      summary: `${where} 没有服务在监听`,
      hint: target.protocol === 'ssh'
        ? '该端口可能不是 SSH。确认设备开放的是 telnet（常见 23 / 31018）还是 ssh（22），并同步修改协议。'
        : '该端口可能不是 telnet。确认端口填写正确（常见 23 / 31018），或设备是否只开了 ssh（22）。',
    }
  }
  if (lower.includes('etimedout') || lower.includes('timeout') || lower.includes('timed out')) {
    return { kind: 'timeout', summary: `连接 ${where} 超时`, hint: '主机不可达或被防火墙拦截；确认与本机网络互通（可先点「测试连通性」）。' }
  }
  if (lower.includes('enotfound') || lower.includes('eai_again')) {
    return { kind: 'dns', summary: `主机名 ${target.host} 无法解析`, hint: '检查主机名拼写，或改用 IP 地址。' }
  }
  if (lower.includes('econnreset')) {
    return {
      kind: 'reset',
      summary: `连接被设备重置（${where}）`,
      hint: '设备在握手/登录阶段主动断开了 TCP：可能是该端口不是对应协议（如把 ssh 连到 telnet 端口）、设备限制了访问来源/并发会话数、或中间防火墙重置。确认协议与端口后重试。',
    }
  }
  if (/host key rejected|host denied|verification failed/i.test(message)) {
    const fp = /SHA256:[A-Za-z0-9+/=]+/.exec(message)?.[0]
    return {
      kind: 'hostkey',
      summary: `主机指纹未受信任${fp === undefined ? '' : `（${fp}）`}`,
      hint: '和 ssh 命令行的 yes/no 一样：在会话里勾选「信任该主机的指纹」后重试。确认该指纹属于目标设备再勾选。',
    }
  }
  if (/auth|invalid|denied|incorrect|failed|bad password|login/i.test(message)) {
    return { kind: 'auth', summary: '用户名或密码被设备拒绝', hint: '确认账号密码；有的设备 telnet 只允许特定视图账号。' }
  }
  return { kind: 'unknown', summary: message, hint: '可点「测试连通性」确认网络层是否通。' }
}
