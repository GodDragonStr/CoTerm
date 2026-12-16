// 在 Electron 里开窗、截图、写出 probe.json 后退出。由 probe-electron.mjs 拉起。
const { app, BrowserWindow } = require('electron')
const { writeFileSync } = require('node:fs')
const { execSync } = require('node:child_process')
const path = require('node:path')

const SHOT = process.env.COTERM_PROBE_SHOT
const OUT = path.join(path.dirname(SHOT), 'probe.json')

function glibc() {
  try {
    return execSync('ldd --version', { encoding: 'utf8' }).split('\n')[0].trim()
  } catch {
    return 'unknown'
  }
}

app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 900,
    height: 600,
    show: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  })
  await win.loadURL(
    'data:text/html;charset=utf-8,' +
      encodeURIComponent(
        `<body style="font:14px monospace;background:#111;color:#0f0;padding:24px">
           <h2>CoTerm Electron probe</h2>
           <p>versions: ${JSON.stringify(process.versions).replace(/"/g, '&quot;')}</p>
         </body>`,
      ),
  )
  await new Promise((r) => setTimeout(r, 1200))
  writeFileSync(OUT + '.stage', 'window-ready')
  const image = await win.webContents.capturePage()
  writeFileSync(SHOT, image.toPNG())
  writeFileSync(
    OUT,
    JSON.stringify(
      {
        glibc: glibc(),
        node: process.versions.node,
        chrome: process.versions.chrome,
        electron: process.versions.electron,
        shotBytes: image.toPNG().length,
      },
      null,
      2,
    ),
  )
  app.exit(0)
})
