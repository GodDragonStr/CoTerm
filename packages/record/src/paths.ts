import { join } from 'node:path'

/** 会话目录：`<base>/sessions/<deviceId>/<YYYYMMDD-HHMMSS>-<sessionId>/` */
export function sessionDir(base: string, deviceId: string, sessionId: string, startedAt: number): string {
  const d = new Date(startedAt)
  const pad = (v: number): string => String(v).padStart(2, '0')
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  return join(base, 'sessions', sanitize(deviceId), `${stamp}-${sessionId}`)
}

export function sanitize(name: string): string {
  return name.replace(/[^\w.@-]+/g, '_').slice(0, 80) || 'unknown'
}
