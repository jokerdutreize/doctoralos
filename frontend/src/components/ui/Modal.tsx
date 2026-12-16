import { useEffect, type ReactNode } from 'react'
import { theme } from '../../styles/theme'

interface Props {
  open:      boolean
  title:     string
  subtitle?: string
  onClose:   () => void
  children:  ReactNode
  footer?:   ReactNode
  width?:    number
}

export default function Modal({ open, title, subtitle, onClose, children, footer, width = 560 }: Props) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null
  return (
    <div
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}
      style={{
        position: 'fixed', inset: 0, zIndex: 1500, background: 'rgba(10,20,35,.45)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
      }}
    >
      <div role="dialog" aria-modal="true" aria-label={title} style={{
        width: '100%', maxWidth: width, maxHeight: 'calc(100vh - 32px)',
        background: theme.color.surface, borderRadius: theme.r.lg,
        border: `1px solid ${theme.color.border}`, boxShadow: theme.shadow.lg,
        display: 'flex', flexDirection: 'column', animation: 'fadeSlideDown .16s ease',
      }}>
        <div style={{ padding: '16px 20px', borderBottom: `1px solid ${theme.color.border}`,
                      display: 'flex', alignItems: 'flex-start', gap: 12 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: theme.color.text }}>{title}</div>
            {subtitle && <div style={{ fontSize: 12, color: theme.color.muted, marginTop: 2 }}>{subtitle}</div>}
          </div>
          <button onClick={onClose} aria-label="Close"
            style={{ fontSize: 20, lineHeight: 1, color: theme.color.muted, padding: 2 }}>×</button>
        </div>
        <div style={{ padding: 20, overflowY: 'auto', flex: 1 }}>{children}</div>
        {footer && (
          <div style={{ padding: '12px 20px', borderTop: `1px solid ${theme.color.border}`,
                        display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}
