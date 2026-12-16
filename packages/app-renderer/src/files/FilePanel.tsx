import { FileBrowser, useSessionFileApi } from './FileBrowser.js'

export interface FilePanelProps {
  sessionId: string
  width: number
  /** 会话配置的默认远端目录（SFTP 选项）。 */
  initialDir?: string
  /** 主机标识，显示在面板标题下方，便于确认目标机器。 */
  label?: string
  onClose: () => void
}

/** SSH 会话的远端文件面板（SFTP）：浏览/上传/下载/删除/新建目录/重命名。 */
export function FilePanel({ sessionId, width, initialDir, label, onClose }: FilePanelProps): JSX.Element {
  const api = useSessionFileApi(sessionId)
  return <FileBrowser api={api} title="文件（SFTP）" subtitle={label} width={width} initialDir={initialDir} progressKey={sessionId} testId="file-panel" onClose={onClose} />
}
