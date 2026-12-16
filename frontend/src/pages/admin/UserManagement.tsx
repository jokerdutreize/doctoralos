import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { adminApi, type ManagedUser, type PermissionCatalog, type UserPage } from '../../api/admin'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { theme } from '../../styles/theme'
import LoadingSpinner from '../../components/ui/LoadingSpinner'
import ConfirmDialog from '../../components/ui/ConfirmDialog'
import Modal from '../../components/ui/Modal'
import UserFormModal from '../../components/admin/UserFormModal'
import AssignDoctorModal, { type AssignTarget } from '../../components/admin/AssignDoctorModal'
import {
  Button, PageHeader, Pager, RoleBadge, SearchInput, Select, SortTH, StatusPill, TD, TH, fmtRelative,
} from '../../components/ui/Form'
import type { DoctorRole, WLTPatientList } from '../../types'

type Tab = 'doctors' | 'staff' | 'all'
const TABS: { id: Tab; label: string }[] = [
  { id: 'doctors', label: 'Doctors' }, { id: 'staff', label: 'Other staff' }, { id: 'all', label: 'All accounts' },
]

type Pending =
  | { kind: 'deactivate' | 'activate' | 'delete'; user: ManagedUser }
  | null

export default function UserManagement() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const { doctor: me } = useAuth()
  const toast = useToast()

  const tab = (params.get('tab') as Tab) || 'doctors'
  const [search, setSearch]     = useState('')
  const [status, setStatus]     = useState<'' | 'true' | 'false'>('')
  const [ordering, setOrdering] = useState('last_name')
  const [page, setPage]         = useState(1)
  const [data, setData]         = useState<UserPage | null>(null)
  const [loading, setLoading]   = useState(true)
  const [error, setError]       = useState<string | null>(null)
  const [catalog, setCatalog]   = useState<PermissionCatalog | null>(null)

  const [editing, setEditing]   = useState<ManagedUser | null | undefined>(undefined)  // undefined = closed
  const [newRole, setNewRole]   = useState<DoctorRole>('doctor')
  const [pending, setPending]   = useState<Pending>(null)
  const [patientsOf, setPatientsOf] = useState<ManagedUser | null>(null)

  useEffect(() => { adminApi.permissionCatalog().then(setCatalog).catch(e => toast.error(e.message)) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ?new=doctor opens the create form (used by dashboard quick actions)
  useEffect(() => {
    const n = params.get('new')
    if (n) {
      setNewRole((n === 'staff' ? 'nurse' : n) as DoctorRole); setEditing(null)
      params.delete('new'); setParams(params, { replace: true })
    }
  }, [params]) // eslint-disable-line react-hooks/exhaustive-deps

  const load = useCallback(() => {
    setLoading(true); setError(null)
    adminApi.listUsers({
      page, search: search || undefined, ordering, is_active: status || undefined,
      role: tab === 'doctors' ? 'doctor' : tab === 'staff' ? 'staff' : undefined,
    })
      .then(setData).catch(e => setError(e.message)).finally(() => setLoading(false))
  }, [page, search, ordering, status, tab])

  useEffect(() => {
    const t = setTimeout(load, search ? 250 : 0)
    return () => clearTimeout(t)
  }, [load, search])

  function switchTab(t: Tab) { setParams(t === 'doctors' ? {} : { tab: t }); setPage(1) }

  async function runPending() {
    if (!pending) return
    const { kind, user } = pending
    try {
      if (kind === 'delete') {
        await adminApi.deleteUser(user.id)
        toast.success(`Account ${user.email} deleted.`)
      } else {
        await adminApi.setActive(user.id, kind === 'activate')
        toast.success(`${user.full_name} ${kind === 'activate' ? 'reactivated' : 'deactivated'}.`)
      }
      load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e)); throw e
    }
  }

  const isDoctorsTab = tab === 'doctors'

  return (
    <div className="dtl-page" style={{ maxWidth: 1500 }}>
      <PageHeader
        title="Doctors & staff"
        subtitle="Create accounts, set roles and permissions, and control platform access."
        actions={<>
          <Button onClick={() => { setNewRole('nurse'); setEditing(null) }}>+ Add staff</Button>
          <Button variant="primary" onClick={() => { setNewRole('doctor'); setEditing(null) }}>+ Add doctor</Button>
        </>}
      />

      {/* Tabs + filters */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        <div style={{ display: 'flex', gap: 4, padding: 4, background: theme.color.surface,
                      border: `1px solid ${theme.color.border}`, borderRadius: theme.r.md }}>
          {TABS.map(t => (
            <button key={t.id} onClick={() => switchTab(t.id)} style={{
              padding: '6px 14px', borderRadius: 6, fontSize: 12.5, fontWeight: 600,
              background: tab === t.id ? theme.color.primaryBg : 'transparent',
              color: tab === t.id ? theme.color.primary : theme.color.text2,
            }}>{t.label}</button>
          ))}
        </div>
        <SearchInput value={search} onChange={v => { setSearch(v); setPage(1) }} placeholder="Search name, email, specialty…" />
        <Select value={status} onChange={e => { setStatus(e.target.value as typeof status); setPage(1) }} style={{ width: 150 }}>
          <option value="">All statuses</option><option value="true">Active</option><option value="false">Deactivated</option>
        </Select>
      </div>

      <div style={{ background: theme.color.surface, border: `1px solid ${theme.color.border}`,
                    borderRadius: theme.r.lg, boxShadow: theme.shadow.sm, overflow: 'hidden' }}>
        {loading && !data ? <LoadingSpinner label="Loading accounts…" /> : error ? (
          <div style={{ padding: 30, color: theme.color.danger, fontSize: 13 }}>{error}</div>
        ) : (
          <div style={{ overflowX: 'auto', opacity: loading ? 0.6 : 1, transition: 'opacity .15s' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr>
                <SortTH label="Name" field="last_name" ordering={ordering} onSort={setOrdering} />
                <SortTH label="Email" field="email" ordering={ordering} onSort={setOrdering} />
                <SortTH label="Role" field="role" ordering={ordering} onSort={setOrdering} />
                {isDoctorsTab && <th style={TH}>Specialty</th>}
                <SortTH label="Patients" field="patient_count" ordering={ordering} onSort={setOrdering} />
                <th style={TH}>Status</th>
                <SortTH label="Last sign-in" field="last_login" ordering={ordering} onSort={setOrdering} />
                <th style={{ ...TH, textAlign: 'right' }}>Actions</th>
              </tr></thead>
              <tbody>
                {data?.results.map(u => {
                  const self = u.id === me?.id
                  const protectedUser = u.role === 'super_admin' && !self
                  const custom = Object.keys(u.permission_overrides ?? {}).length
                  return (
                    <tr key={u.id} style={{ opacity: u.is_active ? 1 : 0.7 }}>
                      <td style={{ ...TD, color: theme.color.text, fontWeight: 600 }}>
                        {u.role === 'doctor' ? 'Dr. ' : ''}{u.full_name}
                        {self && <span style={{ marginLeft: 6, fontSize: 10.5, color: theme.color.primary }}>(you)</span>}
                      </td>
                      <td style={TD}>{u.email}</td>
                      <td style={TD}>
                        <RoleBadge role={u.role} />
                        {custom > 0 && <span title="Has custom permission overrides"
                          style={{ marginLeft: 6, fontSize: 10.5, color: theme.color.warning, fontWeight: 600 }}>+{custom} custom</span>}
                      </td>
                      {isDoctorsTab && <td style={TD}>{u.doctor_profile?.specialty || '—'}</td>}
                      <td style={TD}>
                        {u.role === 'doctor' || (u.patient_count ?? 0) > 0 ? (
                          <button onClick={() => setPatientsOf(u)} style={{ color: theme.color.primary, fontWeight: 600, fontSize: 12.5 }}>
                            {u.patient_count ?? 0}
                          </button>
                        ) : '—'}
                      </td>
                      <td style={TD}><StatusPill active={u.is_active} labels={['Active', 'Deactivated']} /></td>
                      <td style={TD} title={u.last_login ?? ''}>{fmtRelative(u.last_login)}</td>
                      <td style={{ ...TD, textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: 4 }}>
                          <Button size="sm" onClick={() => setEditing(u)} disabled={protectedUser}
                            title={protectedUser ? 'Managed from the server console' : undefined}>Edit</Button>
                          {u.is_active ? (
                            <Button size="sm" onClick={() => setPending({ kind: 'deactivate', user: u })} disabled={self || protectedUser}>Deactivate</Button>
                          ) : (
                            <Button size="sm" onClick={() => setPending({ kind: 'activate', user: u })} disabled={protectedUser}>Activate</Button>
                          )}
                          <Button size="sm" variant="subtle" style={{ color: theme.color.danger }}
                            onClick={() => setPending({ kind: 'delete', user: u })} disabled={self || protectedUser}>Delete</Button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
                {data?.results.length === 0 && (
                  <tr><td colSpan={8} style={{ ...TD, textAlign: 'center', padding: 36, color: theme.color.muted }}>No accounts match these filters.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        {data && <Pager page={page} count={data.count} onPage={setPage} />}
      </div>

      <UserFormModal open={editing !== undefined} user={editing} defaultRole={newRole} catalog={catalog}
        onClose={() => setEditing(undefined)} onSaved={load} />

      <ConfirmDialog
        open={!!pending}
        onClose={() => setPending(null)}
        onConfirm={runPending}
        danger={pending?.kind !== 'activate'}
        title={pending?.kind === 'delete' ? 'Delete account permanently?'
          : pending?.kind === 'deactivate' ? 'Deactivate account?' : 'Reactivate account?'}
        confirmLabel={pending?.kind === 'delete' ? 'Delete account' : pending?.kind === 'deactivate' ? 'Deactivate' : 'Reactivate'}
        typeToConfirm={pending?.kind === 'delete' ? pending.user.email : undefined}
        message={pending && (pending.kind === 'delete' ? (
          <>This permanently removes <strong>{pending.user.full_name}</strong>.
            {(pending.user.patient_count ?? 0) > 0 && <> Their <strong>{pending.user.patient_count}</strong> patient(s) will become unassigned.</>}
            {' '}Activity-log entries are kept. Deactivating is usually the safer choice.</>
        ) : pending.kind === 'deactivate' ? (
          <><strong>{pending.user.full_name}</strong> will be signed out immediately and cannot sign in until reactivated.
            Their patient assignments are kept.</>
        ) : (
          <><strong>{pending.user.full_name}</strong> will be able to sign in again with their existing password.</>
        ))}
      />

      {patientsOf && (
        <DoctorPatientsModal user={patientsOf} onClose={() => { setPatientsOf(null); load() }}
          onOpenPatient={id => navigate(`/patients/${id}`)} />
      )}
    </div>
  )
}

// ── Doctor's patient list with reassignment ───────────────────────────────────
function DoctorPatientsModal({ user, onClose, onOpenPatient }:
  { user: ManagedUser; onClose: () => void; onOpenPatient: (id: number) => void }) {
  const [page, setPage] = useState(1)
  const [data, setData] = useState<WLTPatientList | null>(null)
  const [assign, setAssign] = useState<AssignTarget[] | null>(null)
  const [selected, setSelected] = useState<Set<number>>(new Set())

  const load = useCallback(() => {
    adminApi.userPatients(user.id, page).then(setData).catch(() => setData({ count: 0, next: null, previous: null, results: [] }))
  }, [user.id, page])
  useEffect(load, [load])

  const rows = data?.results ?? []
  const allSel = rows.length > 0 && rows.every(r => selected.has(r.id))

  return (
    <Modal open onClose={onClose} width={820}
      title={`Patients of ${user.role === 'doctor' ? 'Dr. ' : ''}${user.full_name}`}
      subtitle={`${data?.count ?? '…'} active patient(s)`}
      footer={<>
        {selected.size > 0 && (
          <Button variant="primary" onClick={() => setAssign(rows.filter(r => selected.has(r.id)))}>
            Reassign {selected.size} selected…
          </Button>
        )}
        <Button onClick={onClose}>Close</Button>
      </>}
    >
      {!data ? <LoadingSpinner /> : rows.length === 0 ? (
        <div style={{ textAlign: 'center', color: theme.color.muted, padding: 24, fontSize: 13 }}>No patients assigned.</div>
      ) : (<>
        <div style={{ overflowX: 'auto', border: `1px solid ${theme.color.border}`, borderRadius: theme.r.md }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr>
              <th style={{ ...TH, width: 32 }}>
                <input type="checkbox" checked={allSel} aria-label="Select all"
                  onChange={() => setSelected(allSel ? new Set() : new Set(rows.map(r => r.id)))} />
              </th>
              <th style={TH}>ID</th><th style={TH}>Name</th><th style={TH}>Status</th><th style={TH}>MELD</th>
              <th style={{ ...TH, textAlign: 'right' }}></th>
            </tr></thead>
            <tbody>
              {rows.map(p => (
                <tr key={p.id}>
                  <td style={TD}><input type="checkbox" checked={selected.has(p.id)} aria-label={`Select ${p.name}`}
                    onChange={() => setSelected(s => { const n = new Set(s); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n })} /></td>
                  <td style={{ ...TD, fontFamily: 'monospace' }}>{p.patient_id}</td>
                  <td style={{ ...TD, color: theme.color.text, fontWeight: 600 }}>{p.name}</td>
                  <td style={TD}>{p.status || '—'}</td>
                  <td style={TD}>{p.meld_score != null ? p.meld_score.toFixed(0) : '—'}</td>
                  <td style={{ ...TD, textAlign: 'right' }}>
                    <div style={{ display: 'inline-flex', gap: 4 }}>
                      <Button size="sm" onClick={() => onOpenPatient(p.id)}>Open</Button>
                      <Button size="sm" onClick={() => setAssign([p])}>Reassign</Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager page={page} count={data.count} onPage={setPage} />
      </>)}
      {assign && (
        <AssignDoctorModal open patients={assign} onClose={() => setAssign(null)}
          onDone={() => { setSelected(new Set()); load() }} />
      )}
    </Modal>
  )
}
