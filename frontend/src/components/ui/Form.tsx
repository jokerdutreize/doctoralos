/** Small shared form + table primitives for the management screens. */
import type { ButtonHTMLAttributes, CSSProperties, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react'
import { theme } from '../../styles/theme'

type Variant = 'primary' | 'ghost' | 'danger' | 'subtle'

const VARIANTS: Record<Variant, CSSProperties> = {
  primary: { background: theme.color.primary, color: '#fff', border: `1px solid ${theme.color.primary}` },
  danger:  { background: theme.color.danger,  color: '#fff', border: `1px solid ${theme.color.danger}` },
  ghost:   { background: theme.color.surface, color: theme.color.text, border: `1px solid ${theme.color.border}` },
  subtle:  { background: 'transparent', color: theme.color.primary, border: '1px solid transparent' },
}

export function Button({ variant = 'ghost', size = 'md', style, children, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' }) {
  return (
    <button {...rest} style={{
      padding: size === 'sm' ? '4px 10px' : '8px 16px',
      fontSize: size === 'sm' ? 12 : 13, fontWeight: 600, borderRadius: theme.r.sm,
      display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap',
      opacity: rest.disabled ? 0.55 : 1, cursor: rest.disabled ? 'not-allowed' : 'pointer',
      transition: 'filter .12s', ...VARIANTS[variant], ...style,
    }}>{children}</button>
  )
}

const inputStyle: CSSProperties = {
  width: '100%', padding: '8px 10px', fontSize: 13, borderRadius: theme.r.sm,
  border: `1px solid ${theme.color.border}`, outline: 'none', color: theme.color.text,
  background: theme.color.surface,
}

export function Field({ label, error, hint, children, span = 1 }:
  { label: string; error?: string; hint?: string; children: ReactNode; span?: 1 | 2 }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 5, gridColumn: span === 2 ? '1 / -1' : undefined }}>
      <span style={{ fontSize: 11.5, fontWeight: 600, color: theme.color.text2 }}>{label}</span>
      {children}
      {error ? <span style={{ fontSize: 11.5, color: theme.color.danger }}>{error}</span>
        : hint ? <span style={{ fontSize: 11, color: theme.color.muted }}>{hint}</span> : null}
    </label>
  )
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} style={{ ...inputStyle, ...(props.disabled ? { opacity: 0.6 } : {}), ...props.style }} />
}

export function Select({ children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} style={{ ...inputStyle, ...props.style }}>{children}</select>
}

export function SearchInput({ value, onChange, placeholder }:
  { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div style={{ position: 'relative', flex: '1 1 220px', maxWidth: 360 }}>
      <svg style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: theme.color.muted }}
        width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
      </svg>
      <input value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder}
        style={{ ...inputStyle, paddingLeft: 30 }} />
    </div>
  )
}

export function FormGrid({ children }: { children: ReactNode }) {
  return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14 }}>{children}</div>
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div style={{ fontSize: 10.5, fontWeight: 700, color: theme.color.muted, textTransform: 'uppercase',
                  letterSpacing: '0.07em', margin: '18px 0 10px' }}>{children}</div>
  )
}

export function StatusPill({ active, labels = ['Active', 'Inactive'] }: { active: boolean; labels?: [string, string] }) {
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 5, padding: '2px 8px', borderRadius: 999,
      fontSize: 11, fontWeight: 600,
      background: active ? 'var(--c-success-bg)' : 'var(--c-danger-bg)',
      color: active ? theme.color.success : theme.color.danger,
    }}>
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'currentColor' }} />
      {active ? labels[0] : labels[1]}
    </span>
  )
}

export const ROLE_COLORS: Record<string, { bg: string; fg: string }> = {
  super_admin:  { bg: '#F3E5F5', fg: '#6A1B9A' },
  admin:        { bg: '#E8EAF6', fg: '#283593' },
  doctor:       { bg: '#E3F2FD', fg: '#1565C0' },
  nurse:        { bg: '#E0F2F1', fg: '#00695C' },
  receptionist: { bg: '#FFF8E1', fg: '#8D6E00' },
  researcher:   { bg: '#ECEFF1', fg: '#455A64' },
}

export const ROLE_LABELS: Record<string, string> = {
  super_admin: 'Super Admin', admin: 'Administrator', doctor: 'Doctor',
  nurse: 'Nurse', receptionist: 'Receptionist', researcher: 'Researcher',
}

export function RoleBadge({ role }: { role: string }) {
  const c = ROLE_COLORS[role] ?? ROLE_COLORS.researcher
  return (
    <span style={{ padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 600, background: c.bg, color: c.fg, whiteSpace: 'nowrap' }}>
      {ROLE_LABELS[role] ?? role}
    </span>
  )
}

// ── Table helpers ─────────────────────────────────────────────────────────────
export const TH: CSSProperties = {
  padding: '10px 12px', textAlign: 'left', fontSize: 10, fontWeight: 700,
  color: theme.color.muted, textTransform: 'uppercase', letterSpacing: '0.05em',
  borderBottom: `1px solid ${theme.color.border}`, background: theme.color.bg,
  whiteSpace: 'nowrap', position: 'sticky', top: 0, zIndex: 1,
}
export const TD: CSSProperties = {
  padding: '10px 12px', fontSize: 12.5, color: theme.color.text2,
  borderBottom: `1px solid ${theme.color.border}`, whiteSpace: 'nowrap',
}

/** Header cell that toggles DRF-style ordering (`field` / `-field`). */
export function SortTH({ label, field, ordering, onSort, style }:
  { label: string; field: string; ordering: string; onSort: (o: string) => void; style?: CSSProperties }) {
  const active = ordering.replace('-', '') === field
  const desc = ordering.startsWith('-')
  return (
    <th style={{ ...TH, cursor: 'pointer', userSelect: 'none', color: active ? theme.color.primary : TH.color, ...style }}
      onClick={() => onSort(active && !desc ? `-${field}` : field)}
      aria-sort={active ? (desc ? 'descending' : 'ascending') : 'none'}>
      {label} <span style={{ opacity: active ? 1 : 0.3 }}>{active && desc ? '▼' : '▲'}</span>
    </th>
  )
}

export function Pager({ page, count, pageSize = 25, onPage }:
  { page: number; count: number; pageSize?: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(count / pageSize))
  if (pages <= 1) return null
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px',
                  borderTop: `1px solid ${theme.color.border}`, fontSize: 12, color: theme.color.muted, flexWrap: 'wrap', gap: 8 }}>
      <span>{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, count)} of {count}</span>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <Button size="sm" onClick={() => onPage(page - 1)} disabled={page <= 1}>‹ Prev</Button>
        <span>Page {page} / {pages}</span>
        <Button size="sm" onClick={() => onPage(page + 1)} disabled={page >= pages}>Next ›</Button>
      </div>
    </div>
  )
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12,
                  marginBottom: 20, flexWrap: 'wrap' }}>
      <div>
        <h1 style={{ fontSize: 22, fontWeight: 700, color: theme.color.text, margin: 0 }}>{title}</h1>
        {subtitle && <div style={{ fontSize: 13, color: theme.color.text2, marginTop: 3 }}>{subtitle}</div>}
      </div>
      {actions && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{actions}</div>}
    </div>
  )
}

export function fmtDateTime(iso: string | null | undefined) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export function fmtRelative(iso: string | null | undefined) {
  if (!iso) return 'never'
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}
