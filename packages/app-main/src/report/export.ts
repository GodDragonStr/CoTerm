import { BrowserWindow } from 'electron'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export interface ExportResult {
  pngPath: string
  pdfPath: string
}

/**
 * 用离屏 BrowserWindow 把报告 HTML 渲染成 PNG + PDF。
 *
 * 为什么不用 node-canvas：原生依赖、字体、glibc 全是坑；Chromium 本来就在手边，
 * 字体与终端外观天然一致（spec §8 / M5）。
 */
export async function exportReport(o: { html: string; outDir: string; baseName: string }): Promise<ExportResult> {
  await mkdir(o.outDir, { recursive: true })
  const win = new BrowserWindow({
    show: false,
    width: 1100,
    height: 1400,
    backgroundColor: '#101418',
    webPreferences: { offscreen: false, contextIsolation: true, nodeIntegration: false },
  })

  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(o.html)}`)
    // 等一帧，确保字体与布局稳定后再截图
    await new Promise((r) => setTimeout(r, 350))

    const image = await win.webContents.capturePage()
    const pngPath = join(o.outDir, `${o.baseName}.png`)
    await writeFile(pngPath, image.toPNG())

    const pdf = await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4' })
    const pdfPath = join(o.outDir, `${o.baseName}.pdf`)
    await writeFile(pdfPath, pdf)

    return { pngPath, pdfPath }
  } finally {
    win.destroy()
  }
}
