import { useState } from 'react'
import { Dialog } from './Dialog.js'
import { T, buttonBase, errorText, inputStyle, labelStyle, primaryButton } from './theme.js'

export interface PromptDialogProps {
  title: string
  subtitle?: string
  label?: string
  defaultValue?: string
  placeholder?: string
  multiline?: boolean
  confirmText?: string
  testId?: string
  /** 确认回调：抛错则停留在对话框并内联显示错误；正常返回则关闭。 */
  onConfirm: (value: string) => Promise<void> | void
  onCancel: () => void
}

/**
 * 应用内文本输入对话框：替代 Electron 不支持的 `window.prompt`
 * （`prompt() is and will not be supported.`）。取消/确定都是真实按钮，
 * 且确认失败（如 JSON 非法）会在框内显示错误，不会静默失败。
 */
export function PromptDialog({
  title,
  subtitle,
  label,
  defaultValue = '',
  placeholder,
  multiline = false,
  confirmText = '确定',
  testId,
  onConfirm,
  onCancel,
}: PromptDialogProps): JSX.Element {
  const [value, setValue] = useState(defaultValue)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function confirm(): Promise<void> {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await onConfirm(value)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title={title} {...(subtitle === undefined ? {} : { subtitle })} {...(testId === undefined ? {} : { testId })} onClose={onCancel}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: T.space.sm }}>
        {label !== undefined && <label htmlFor="coterm-prompt-input" style={labelStyle}>{label}</label>}
        {multiline ? (
          <textarea
            id="coterm-prompt-input"
            data-testid="prompt-input"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            {...(placeholder === undefined ? {} : { placeholder })}
            rows={8}
            style={{ ...inputStyle, fontFamily: T.font.mono, resize: 'vertical' }}
          />
        ) : (
          <input
            id="coterm-prompt-input"
            data-testid="prompt-input"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            {...(placeholder === undefined ? {} : { placeholder })}
            style={inputStyle}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void confirm()
              }
            }}
          />
        )}
        {error !== '' && <div data-testid="prompt-error" style={errorText}>{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: T.space.sm, paddingTop: T.space.sm, borderTop: `1px solid ${T.color.border}` }}>
          <button type="button" style={buttonBase} onClick={onCancel} data-testid="prompt-cancel">
            取消
          </button>
          <button type="button" style={{ ...primaryButton, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={() => void confirm()} data-testid="prompt-confirm">
            {busy ? '处理中…' : confirmText}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
