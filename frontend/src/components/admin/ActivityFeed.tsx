import { theme } from '../../styles/theme'
import { fmtRelative, fmtDateTime } from '../ui/Form'
import type { AuditEntry } from '../../api/admin'

export const ACTION_COLORS: Record<string, { bg: string; color: string }> = {
  LOGIN:        { bg: '#E3F2FD', color: '#1565C0' },
  LOGOUT:       { bg: '#F3E5F5', color: '#6A1B9A' },
  LOGIN_FAILED: { bg: '#FFEBEE', color: '#C62828' },
  CREATE:       { bg: '#E8F5E9', color: '#2E7D32' },
  UPDATE:       { bg: '#FFF3E0', color: '#E65100' },
  DELETE:       { bg: '#FFEBEE', color: '#C62828' },
  ARCHIVE:      { bg: '#FBE9E7', color: '#BF360C' },
  RESTORE:      { bg: '#E0F2F1', color: '#00695C' },
  ASSIGN:       { bg: '#E8EAF6', color: '#283593' },
  ACTIVATE:     { bg: '#E8F5E9', color: '#2E7D32' },
  DEACTIVATE:   { bg: '#ECEFF1', color: '#37474F' },
  PERMISSIONS:  { bg: '#F3E5F5', color: '#6A1B9A' },
  READ:         { bg: '#ECEFF1', color: '#37474F' },
  EXPORT:       { bg: '#F9FBE7', color: '#558B2F' },
}

export function actionStyle(action: string) {
  return ACTION_COLORS[action] ?? { bg: '#F5F5F5', color: '#616161' }
}

export function ActionBadge({ action, label }: { action: string; label?: string }) {
  const s = actionStyle(action)
  return (
    <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: 10.5,
                   fontWeight: 700, background: s.bg, color: s.color, whiteSpace: 'nowrap' }}>
      {label ?? action}
    </span>
  )
}

export default function ActivityFeed({ items }: { items: AuditEntry[] }) {
  if (!items.length) {
    return <div style={{ fontSize: 13, color: theme.color.muted, padding: '20px 0', textAlign: 'center' }}>No activity recorded yet.</div>
  }
  return (
    <ul style={{ listStyle: 'none' }}>
      {items.map(a => (
        <li key={a.id} style={{ display: 'flex', gap: 10, padding: '9px 0', borderBottom: `1px solid ${theme.color.border}` }}>
          <div style={{ paddingTop: 1 }}><ActionBadge action={a.action} label={a.action_display} /></div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 12.5, color: theme.color.text, lineHeight: 1.4 }}>{a.description || `${a.action} ${a.resource_type}`}</div>
            <div style={{ fontSize: 11, color: theme.color.muted, marginTop: 2 }} title={fmtDateTime(a.timestamp)}>
              {a.user_name} · {fmtRelative(a.timestamp)}
            </div>
          </div>
        </li>
      ))}
    </ul>
  )
}
