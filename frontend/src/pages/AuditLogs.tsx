import { Fragment, useState, useEffect, useCallback } from 'react'
import { apiFetch } from '../api/client'
import type { AuditEntry } from '../api/admin'
import { theme } from '../styles/theme'
import LoadingSpinner from '../components/ui/LoadingSpinner'
import { ActionBadge } from '../components/admin/ActivityFeed'
import {
  Button, Input, PageHeader, Pager, RoleBadge, SearchInput, Select, TD, TH, fmtDateTime,
} from '../components/ui/Form'

interface AuditPage {
  count:    number
  next:     string | null
  previous: string | null
  results:  AuditEntry[]
}

const ACTION_GROUPS: { label: string; value: string }[] = [
  { label: 'All actions', value: '' },
  { label: 'Patient changes (create / update)', value: 'CREATE,UPDATE' },
  { label: 'Assignments', value: 'ASSIGN' },
  { label: 'Archive / restore / delete', value: 'ARCHIVE,RESTORE,DELETE' },
  { label: 'Account status', value: 'ACTIVATE,DEACTIVATE' },
  { label: 'Role & permission changes', value: 'PERMISSIONS' },
  { label: 'Sign-ins', value: 'LOGIN,LOGOUT' },
  { label: 'Failed sign-ins', value: 'LOGIN_FAILED' },
]

function ChangeTable({ changes }: { changes: Record<string, unknown> }) {
  const entries = Object.entries(changes)
  if (!entries.length) return <span style={{ color: theme.color.muted }}>No field-level details recorded.</span>
  return (
    <table style={{ borderCollapse: 'collapse', fontSize: 12 }}>
      <tbody>
        {entries.map(([k, v]) => {
          const pair = Array.isArray(v) && v.length === 2
          const fmt = (x: unknown) => x === null || x === '' || x === undefined ? '∅' : typeof x === 'object' ? JSON.stringify(x) : String(x)
          return (
            <tr key={k}>
              <td style={{ padding: '3px 14px 3px 0', color: theme.color.muted, fontFamily: 'monospace', verticalAlign: 'top' }}>{k}</td>
              <td style={{ padding: '3px 0', color: theme.color.text, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                {pair ? <><span style={{ color: theme.color.danger, textDecoration: 'line-through' }}>{fmt(v[0])}</span>
                  {' → '}<span style={{ color: theme.color.success }}>{fmt(v[1])}</span></> : fmt(v)}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

/** Platform activity log — who did what, when (requires audit.view). */
export default function AuditLogs() {
  const [data, setData]         = useState<AuditPage | null>(null)
  const [page, setPage]         = useState(1)
  const [search, setSearch]     = useState('')
  const [action, setAction]     = useState('')
  const [resource, setResource] = useState('')
  const [from, setFrom]         = useState('')
  const [to, setTo]             = useState('')
  const [loading, setLoading]   = useState(true)
  const [error, setError]       = useState<string | null>(null)
  const [open, setOpen]         = useState<number | null>(null)

  const fetchLogs = useCallback(() => {
    setLoading(true); setError(null)
    const params = new URLSearchParams({ page: String(page) })
    if (search)   params.set('search', search)
    if (action)   params.set('action', action)
    if (resource) params.set('resource_type', resource)
    if (from)     params.set('date_from', from)
    if (to)       params.set('date_to', to)
    apiFetch<AuditPage>(`/audit/logs/?${params}`)
      .then(setData)
      .catch(e => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false))
  }, [page, search, action, resource, from, to])

  useEffect(() => {
    const t = setTimeout(fetchLogs, search ? 250 : 0)
    return () => clearTimeout(t)
  }, [fetchLogs, search])

  const filtered = !!(search || action || resource || from || to)
  const reset = () => setPage(1)

  return (
    <div className="dtl-page" style={{ maxWidth: 1600 }}>
      <PageHeader
        title="Activity log"
        subtitle={`Accountability trail for patient records, assignments, accounts and sign-ins${data ? ` — ${data.count.toLocaleString()} events` : ''}`}
      />

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        <SearchInput value={search} onChange={v => { setSearch(v); reset() }} placeholder="Search user, description, record ID…" />
        <Select value={action} onChange={e => { setAction(e.target.value); reset() }} style={{ width: 240 }}>
          {ACTION_GROUPS.map(g => <option key={g.value} value={g.value}>{g.label}</option>)}
        </Select>
        <Select value={resource} onChange={e => { setResource(e.target.value); reset() }} style={{ width: 150 }}>
          <option value="">All records</option>
          <option value="Patient">Patients</option>
          <option value="User">Accounts</option>
          <option value="ClinicalEvent">Clinical events</option>
          <option value="Appointment">Appointments</option>
        </Select>
        <Input type="date" value={from} onChange={e => { setFrom(e.target.value); reset() }} style={{ width: 150 }} aria-label="From date" />
        <Input type="date" value={to} onChange={e => { setTo(e.target.value); reset() }} style={{ width: 150 }} aria-label="To date" />
        {filtered && (
          <Button size="sm" variant="subtle" onClick={() => {
            setSearch(''); setAction(''); setResource(''); setFrom(''); setTo(''); reset()
          }}>Clear filters</Button>
        )}
      </div>

      <div style={{ background: theme.color.surface, border: `1px solid ${theme.color.border}`,
                    borderRadius: theme.r.lg, overflow: 'hidden', boxShadow: theme.shadow.sm }}>
        {loading && !data ? (
          <LoadingSpinner />
        ) : error ? (
          <div style={{ padding: '40px 24px', color: theme.color.danger, textAlign: 'center' }}>
            <strong>Failed to load the activity log</strong>
            <div style={{ fontSize: 12, marginTop: 4, color: theme.color.muted }}>{error}</div>
          </div>
        ) : !data || data.results.length === 0 ? (
          <div style={{ padding: '48px 24px', textAlign: 'center', color: theme.color.muted, fontSize: 13 }}>
            {filtered ? 'No events match these filters.' : 'No activity recorded yet.'}
          </div>
        ) : (
          <div style={{ overflowX: 'auto', opacity: loading ? 0.6 : 1 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={TH}>Date &amp; time</th>
                  <th style={TH}>Performed by</th>
                  <th style={TH}>Action</th>
                  <th style={TH}>Record</th>
                  <th style={TH}>Description</th>
                  <th style={TH}>IP</th>
                </tr>
              </thead>
              <tbody>
                {data.results.map(log => (
                  <Fragment key={log.id}>
                    <tr onClick={() => setOpen(o => o === log.id ? null : log.id)} style={{ cursor: 'pointer',
                        background: open === log.id ? theme.color.bg : undefined }}>
                      <td style={TD}><span style={{ fontFamily: 'monospace', fontSize: 12 }}>{fmtDateTime(log.timestamp)}</span></td>
                      <td style={TD}>
                        <div style={{ fontWeight: 600, color: theme.color.text, fontSize: 12.5, display: 'flex', gap: 6, alignItems: 'center' }}>
                          {log.user_name} {log.user_role && <RoleBadge role={log.user_role} />}
                        </div>
                        {log.user_email && <div style={{ fontSize: 11, color: theme.color.muted }}>{log.user_email}</div>}
                      </td>
                      <td style={TD}><ActionBadge action={log.action} label={log.action_display} /></td>
                      <td style={TD}>
                        <span style={{ color: theme.color.text }}>{log.resource_type}</span>
                        {log.resource_id && <span style={{ color: theme.color.muted, marginLeft: 4 }}>#{log.resource_id}</span>}
                        {log.patient_label && log.resource_type !== 'Patient' && (
                          <div style={{ fontSize: 11, color: theme.color.muted }}>Patient {log.patient_label}</div>
                        )}
                        {log.patient_label && log.resource_type === 'Patient' && (
                          <div style={{ fontSize: 11, color: theme.color.muted }}>{log.patient_label}</div>
                        )}
                      </td>
                      <td style={{ ...TD, whiteSpace: 'normal', minWidth: 280, color: theme.color.text }}>
                        {log.description || '—'}
                        {Object.keys(log.changes ?? {}).length > 0 && (
                          <span style={{ marginLeft: 6, fontSize: 11, color: theme.color.primary }}>
                            {open === log.id ? '▾ hide details' : '▸ details'}
                          </span>
                        )}
                      </td>
                      <td style={TD}><span style={{ fontFamily: 'monospace', fontSize: 11 }}>{log.ip_address || '—'}</span></td>
                    </tr>
                    {open === log.id && (
                      <tr>
                        <td colSpan={6} style={{ ...TD, background: theme.color.bg, whiteSpace: 'normal', padding: '12px 18px' }}>
                          <ChangeTable changes={log.changes ?? {}} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && <Pager page={page} count={data.count} onPage={setPage} />}
      </div>
    </div>
  )
}
