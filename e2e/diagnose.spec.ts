import { _electron as electron, expect, test } from '@playwright/test'
import { createServer } from 'node:net'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('诊断会探测当前端口并识别协议（不再瞎建议）', async () => {
  // 一个只说 SSH 的端口
  const srv = createServer((sock) => {
    sock.on('error', () => undefined)
    sock.write('SSH-2.0-OpenSSH_8.3\r\n')
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const port = (srv.address() as { port: number }).port

  const app = await electron.launch({
    args: ['out/app/main.cjs', '--no-sandbox'],
    env: { ...process.env, HOME: resolve(ROOT, '.cache/home'), XDG_CONFIG_HOME: resolve(ROOT, '.cache/xdg-config'), XDG_CACHE_HOME: resolve(ROOT, '.cache/xdg-cache'), COTERM_DATA_DIR: mkdtempSync(resolve(tmpdir(), 'diag-')) } as Record<string, string>,
  })
  const win = await app.firstWindow()
  await win.getByTestId('device-new').click()
  const dlg = win.getByTestId('device-editor')
  await dlg.getByLabel('主机').fill('127.0.0.1')
  await dlg.getByLabel('端口').fill(String(port))
  await dlg.getByLabel('协议').selectOption('telnet') // 故意选错
  await dlg.getByTestId('session-diagnose').click()

  const result = dlg.getByTestId('session-diagnose-result')
  await expect(result).toContainText('←当前', { timeout: 15000 })
  await expect(result).toContainText('ssh')
  // 建议应指向"改为 ssh"，而不是换到别的端口
  await expect(dlg.getByTestId('session-advice')).toContainText('与所选协议不一致')
  await dlg.getByTestId('session-apply-suggestion').click()
  await expect(dlg.getByLabel('协议')).toHaveValue('ssh')
  await expect(dlg.getByLabel('端口')).toHaveValue(String(port))
  await app.close()
  srv.close()
})
