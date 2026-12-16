/** 设计令牌：颜色/间距/字号/圆角集中管理，避免各组件各写一套 inline 值。 */
export const T = {
  color: {
    bg: '#0b0e13',
    panel: '#10151c',
    panelAlt: '#161d27',
    border: '#222c38',
    borderStrong: '#2f3b4a',
    text: '#e6ecf3',
    textDim: '#9aa8b8',
    textFaint: '#6b7787',
    accent: '#4d9fff',
    accentHover: '#3b8ae6',
    accentText: '#ffffff',
    danger: '#ef6b73',
    dangerBg: '#2a1517',
    success: '#3fb98a',
    warn: '#e0a84e',
    gutter: '#090c10',
  },
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 },
  radius: { sm: 6, md: 8, lg: 12 },
  shadow: {
    sm: '0 1px 2px rgba(0,0,0,0.35)',
    md: '0 6px 20px rgba(0,0,0,0.40)',
    lg: '0 24px 64px rgba(0,0,0,0.55)',
  },
  transition: '140ms cubic-bezier(0.2, 0, 0.2, 1)',
  font: {
    ui: '"Noto Sans CJK SC", "Source Han Sans", system-ui, -apple-system, "Segoe UI", sans-serif',
    mono: [
      '"DejaVu Sans Mono"', // 度量基准：等宽、覆盖 Latin/制表/框线
      '"Noto Sans Mono CJK SC"',
      '"Source Han Sans SC"', // 思源黑体（本机已装）
      '"Noto Sans CJK SC"',
      '"WenQuanYi Zen Hei"',
      '"Noto Color Emoji"',
      '"DejaVu Sans"', // 常见符号兜底
      'ui-monospace',
      'monospace',
    ].join(', '),
    size: { xs: 11, sm: 12, md: 13, lg: 15, xl: 18 },
  },
} as const

export const inputStyle: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '8px 11px',
  background: T.color.bg,
  color: T.color.text,
  border: `1px solid ${T.color.border}`,
  borderRadius: T.radius.sm,
  fontSize: T.font.size.md,
  fontFamily: T.font.ui,
  outline: 'none',
}

export const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: T.font.size.sm,
  color: T.color.textDim,
  marginBottom: T.space.xs,
}

export const buttonBase: React.CSSProperties = {
  padding: '7px 14px',
  borderRadius: T.radius.sm,
  border: `1px solid ${T.color.border}`,
  background: T.color.panelAlt,
  color: T.color.text,
  fontSize: T.font.size.sm,
  fontFamily: T.font.ui,
  cursor: 'pointer',
  lineHeight: 1.4,
}

export const primaryButton: React.CSSProperties = {
  ...buttonBase,
  background: T.color.accent,
  borderColor: T.color.accent,
  color: T.color.accentText,
  fontWeight: 600,
}

export const iconButton: React.CSSProperties = {
  ...buttonBase,
  padding: '4px 8px',
  fontSize: T.font.size.xs,
}

export const fieldHint: React.CSSProperties = {
  fontSize: T.font.size.xs,
  color: T.color.textFaint,
  marginTop: T.space.xs,
}

export const errorText: React.CSSProperties = {
  fontSize: T.font.size.xs,
  color: T.color.danger,
  marginTop: T.space.xs,
}

/** 表单区块标题（连接对话框里的"基本信息/认证/高级"）。 */
export const sectionTitle: React.CSSProperties = {
  fontSize: T.font.size.xs,
  letterSpacing: 1,
  textTransform: 'uppercase',
  color: T.color.textFaint,
  margin: `${T.space.md} 0 ${T.space.sm}`,
  paddingBottom: T.space.xs,
  borderBottom: `1px solid ${T.color.border}`,
}
