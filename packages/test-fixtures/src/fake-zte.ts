import { createServer, type Server, type Socket } from 'node:net'

export interface FakeZteOptions {
  /** 用真机捕获的 chunk 流回放 `show isis adj`（fixtures/zte/isis-flood.jsonl）。 */
  isisFlood?: Array<{ t: number; data: string }>
  user: string
  password: string
  bannerText?: string
  /** 未执行 terminal length 0 时是否插入 --More--（默认 true）。 */
  enablePaging?: boolean
  pageLines?: number
  /** show version 的输出行数，默认 60。 */
  totalLines?: number
  clockText?: string
  latencyMs?: number
}

export interface FakeZteHandle {
  port: number
  close: () => Promise<void>
  connections: () => number
  /** 模拟设备掉电/重启：断开全部现有连接，但监听仍在，允许后续重连。 */
  dropConnections: () => void
}

const BANNER = 'Warning: Telnet is not a secure protocol, and it is recommended to use SSH.\r\n\r\nUsername:'
const MOTD = '\r\n\r\n        **********************************************\r\n        Welcome to ZXR10 Carrier-Class High-end Router\r\n        **********************************************\r\n\r\nrp2#'

/**
 * 假 ZTE 设备：按真机实测行为重放（banner → Username → Password → MOTD → rp2#，
 * `terminal length 0` 关分页、`show version` 分页、非法命令报 %Error 140303）。
 * CI 里没有真机，这个 fixture 就是回归基线。
 */
export async function startFakeZte(o: FakeZteOptions): Promise<FakeZteHandle> {
  let connections = 0
  const sockets = new Set<Socket>()

  const server: Server = createServer((socket) => {
    connections += 1
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))

    let stage: 'user' | 'password' | 'shell' = 'user'
    let paging = o.enablePaging ?? true
    let buffer = ''
    const pageSize = o.pageLines ?? 24

    // 真实设备（实测 OpenSSH+Linux）会先发 OSC 标题序列：ESC ] 0 ; title BEL。
    // 假设备必须复现，否则"BEL 被过滤导致输出被吞"这类 bug 测不出来。
    socket.write('\x1b]0;coterm@fixture:~\x07')
    socket.write(o.bannerText ?? BANNER)

    socket.on('data', (chunk) => {
      // 真机（ZTE 实测）由服务端逐字符回显；假设备必须同样回显，
      // 否则"打字有没有回显"这条产品行为在 E2E 里根本测不出来。
      if (stage !== 'password') socket.write(chunk)
      // 客户端回车可能只发 \r（xterm 的 Enter 就是 \r），真机同样接受，假设备不能只认 \n。
      // 真机在行缓冲里处理退格（0x08/0x7f）：假设备必须一样，否则测不出"退格是否可用"。
      const incoming = chunk.toString('utf8').replace(/\r\n?/g, '\n')
      buffer += incoming
      let index = buffer.indexOf('\n')
      while (index >= 0) {
        const rawLine = buffer.slice(0, index)
        buffer = buffer.slice(index + 1)
        // 把退格应用到行缓冲：真机行为（0x08 / 0x7f 都算退格）
        const BS = String.fromCharCode(0x08)
        const DEL = String.fromCharCode(0x7f)
        let line = rawLine.replace(/\r$/, '')
        for (;;) {
          const idx = line.split('').findIndex((c) => c === BS || c === DEL)
          if (idx < 0) break
          line = line.slice(0, Math.max(0, idx - 1)) + line.slice(idx + 1)
        }
        handleLine(line)
        index = buffer.indexOf('\n')
      }
    })

    function writeOut(text: string): void {
      if (o.latencyMs !== undefined) setTimeout(() => socket.write(text), o.latencyMs)
      else socket.write(text)
    }

    function paged(lines: string[]): void {
      if (!paging) {
        writeOut(lines.join('\r\n') + '\r\n')
        return
      }
      let i = 0
      const page = (): void => {
        const slice = lines.slice(i, i + pageSize)
        i += pageSize
        writeOut(slice.join('\r\n') + '\r\n')
        if (i < lines.length) {
          writeOut(' --More--')
          socket.once('data', (c) => {
            if (c.toString().includes(' ')) page()
          })
        } else {
          writeOut('rp2#')
        }
      }
      page()
    }

    function handleLine(line: string): void {
      const cmd = line.trim()
      if (stage === 'user') {
        if (cmd.length > 0) {
          stage = 'password'
          writeOut('\r\nPassword:')
        }
        return
      }
      if (stage === 'password') {
        if (cmd === o.password && line.length > 0) {
          stage = 'shell'
          writeOut(MOTD)
        } else {
          writeOut('\r\n% Login invalid\r\n\r\nUsername:')
          stage = 'user'
        }
        return
      }

      if (cmd === '') {
        writeOut('\r\nrp2#')
        return
      }
      if (cmd === 'terminal length 0') {
        paging = false
        writeOut(`${cmd}\r\nrp2#`)
        return
      }
      if (cmd === 'show version') {
        const lines = ['show version', 'ZXR10 M6000-3S', 'ZTE ZXR10 Software, Version: T8000v4.00.10(develop), Release software']
        for (let i = 3; i < (o.totalLines ?? 60); i++) {
          // 故意在 80 列处硬换行，复现设备行为
          lines.push(`board-${i}`.padEnd(80, 'x'))
        }
        paged(lines)
        return
      }
      if (/^terminal width \d+$/.test(cmd)) {
        writeOut(`${cmd}\r\nrp2#`)
        return
      }
      if (cmd === 'show isis adjacency' || cmd === 'sho isis adj' || cmd === 'show isis adj') {
        if (o.isisFlood !== undefined) {
          // 按真机节奏回放（数据量大，逐 chunk 按时序发）
          let i = 0
          const sendNext = (): void => {
            if (i >= o.isisFlood!.length) return
            const rec = o.isisFlood![i++] as { t: number; data: string }
            socket.write(Buffer.from(rec.data, 'binary'))
            setTimeout(sendNext, 5)
          }
          sendNext()
          return
        }
        const lines: string[] = [cmd, 'ISIS adjacency information:', '']
        lines.push('System ID            Interface        State     Holdtime  Type')
        for (let i = 0; i < 45; i++) {
          lines.push(`0000.0000.${String(1000 + i).padStart(4, '0')}  xgei-0/2/0/${i}   UP        ${20 + i}        L1L2`)
        }
        lines.push('', 'Total: 45 adjacencies')
        paged(lines)
        return
      }
      if (cmd === 'show clock') {
        writeOut(`show clock\r\n${o.clockText ?? '16:34:28 UTC Tue Nov 17 2026'}\r\nrp2#`)
        return
      }
      writeOut(`${cmd}\r\n${cmd}\r\n  ^\r\n%Error 140303: Invalid input detected at '^' marker.\r\nrp2#`)
    }
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0

  return {
    port,
    connections: () => connections,
    dropConnections: () => {
      for (const s of sockets) s.destroy()
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy()
        server.close(() => resolve())
      }),
  }
}
