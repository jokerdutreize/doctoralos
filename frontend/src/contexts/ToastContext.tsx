import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { theme } from '../styles/theme'

type Kind = 'success' | 'error' | 'info'
interface Toast { id: number; kind: Kind; message: string }

interface ToastApi {
  success(msg: string): void
  error(msg: string): void
  info(msg: string): void
}

const ToastContext = createContext<ToastApi | null>(null)

const COLORS: Record<Kind, { bg: string; border: string; fg: string; icon: string }> = {
  success: { bg: 'var(--c-success-bg)', border: theme.color.success, fg: theme.color.success, icon: '✓' },
  error:   { bg: 'var(--c-danger-bg)',  border: theme.color.danger,  fg: theme.color.danger,  icon: '!' },
  info:    { bg: 'var(--c-primary-bg)', border: theme.color.primary, fg: theme.color.primary, icon: 'i' },
}

let nextId = 1

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])

  const dismiss = useCallback((id: number) => setToasts(ts => ts.filter(t => t.id !== id)), [])
  const push = useCallback((kind: Kind, message: string) => {
    const id = nextId++
    setToasts(ts => [...ts.slice(-3), { id, kind, message }])
    setTimeout(() => dismiss(id), kind === 'error' ? 7000 : 4000)
  }, [dismiss])

  const api: ToastApi = {
    success: m => push('success', m),
    error:   m => push('error', m),
    info:    m => push('info', m),
  }

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div aria-live="polite" style={{
        position: 'fixed', right: 16, bottom: 16, zIndex: 2000,
        display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 'min(380px, calc(100vw - 32px))',
      }}>
        {toasts.map(t => {
          const c = COLORS[t.kind]
          return (
            <div key={t.id} role={t.kind === 'error' ? 'alert' : 'status'} style={{
              display: 'flex', alignItems: 'flex-start', gap: 10, padding: '11px 14px',
              background: theme.color.surface,
              borderTop: `1px solid ${theme.color.border}`, borderRight: `1px solid ${theme.color.border}`,
              borderBottom: `1px solid ${theme.color.border}`, borderLeft: `4px solid ${c.border}`,
              borderRadius: theme.r.md, boxShadow: theme.shadow.lg,
              animation: 'fadeSlideDown .18s ease',
            }}>
              <span style={{
                width: 20, height: 20, borderRadius: '50%', background: c.bg, color: c.fg,
                fontSize: 12, fontWeight: 800, display: 'flex', alignItems: 'center',
                justifyContent: 'center', flexShrink: 0,
              }}>{c.icon}</span>
              <span style={{ fontSize: 13, color: theme.color.text, flex: 1, lineHeight: 1.45 }}>{t.message}</span>
              <button onClick={() => dismiss(t.id)} aria-label="Dismiss"
                style={{ color: theme.color.muted, fontSize: 16, lineHeight: 1 }}>×</button>
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used inside ToastProvider')
  return ctx
}
