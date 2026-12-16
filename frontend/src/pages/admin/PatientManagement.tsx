import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { patientsApi } from '../../api/patients'
import { adminApi, type DoctorOption } from '../../api/admin'
import { usePermissions } from '../../hooks/usePermissions'
import { useToast } from '../../contexts/ToastContext'
import { theme } from '../../styles/theme'
import LoadingSpinner from '../../components/ui/LoadingSpinner'
import ConfirmDialog from '../../components/ui/ConfirmDialog'
import PatientFormModal from '../../components/admin/PatientFormModal'
import AssignDoctorModal, { type AssignTarget } from '../../components/admin/AssignDoctorModal'
import {
  Button, PageHeader, Pager, SearchInput, Select, SortTH, TD, TH, fmtDateTime,
} from '../../components/ui/Form'
import type { WLTPatient, WLTPatientList } from '../../types'

type Pending = { kind: 'archive' | 'restore' | 'delete'; patient: WLTPatient } | null

/**
 * Global patient administration. Every control is gated by the user's
 * permissions; the API enforces the same rules (and scopes the list).
 */
export default function PatientManagement() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const toast = useToast()
  const { can, isSuperAdmin, canEditPatient } = usePermissions()
  const canAssign = can('patients.assign')
  const canArchive = can('patients.archive')

  const [search, setSearch]     = useState('')
  const [doctor, setDoctor]     = useState(params.get('doctor') ?? '')
  const [view, setView]         = useState<'active' | 'archived'>('active')
  const [status, setStatus]     = useState('')
  const [ordering, setOrdering] = useState('-created_at')
  const [page, setPage]         = useState(1)
  const [data, setData]         = useState<WLTPatientList | null>(null)
  const [loading, setLoading]   = useState(true)
  const [error, setError]       = useState<string | null>(null)
  const [doctors, setDoctors]   = useState<DoctorOption[]>([])
  const [selected, setSelected] = useState<Map<number, WLTPatient>>(new Map())

  const [editing, setEditing]   = useState<WLTPatient | null | undefined>(undefined)
  const [assign, setAssign]     = useState<AssignTarget[] | null>(null)
  const [pending, setPending]   = useState<Pending>(null)

  useEffect(() => {
    if (canAssign) adminApi.doctors(true).then(setDoctors).catch(() => {})
  }, [canAssign])

  useEffect(() => {
    if (params.get('new') && can('patients.create')) {
      setEditing(null); params.delete('new'); setParams(params, { replace: true })
    }
  }, [params]) // eslint-disable-line react-hooks/exhaustive-deps

  const load = useCallback(() => {
    setLoading(true); setError(null)
    patientsApi.list({
      page, search: search || undefined, ordering,
      doctor: doctor || undefined, status: status || undefined,
      archived: view === 'archived' ? 'only' : undefined,
    }).then(setData).catch(e => setError(e.message)).finally(() => setLoading(false))
  }, [page, search, ordering, doctor, status, view])

  useEffect(() => {
    const t = setTimeout(load, search ? 250 : 0)
    return () => clearTimeout(t)
  }, [load, search])

  const reset = () => setPage(1)
  const rows = data?.results ?? []
  const allSel = rows.length > 0 && rows.every(r => selected.has(r.id))

  function toggle(p: WLTPatient) {
    setSelected(s => { const n = new Map(s); if (n.has(p.id)) n.delete(p.id); else n.set(p.id, p); return n })
  }
  function toggleAll() {
    setSelected(s => {
      const n = new Map(s)
      if (allSel) rows.forEach(r => n.delete(r.id)); else rows.forEach(r => n.set(r.id, r))
      return n
    })
  }

  async function runPending() {
    if (!pending) return
    const { kind, patient } = pending
    try {
      if (kind === 'archive') await patientsApi.archive(patient.id)
      else if (kind === 'restore') await patientsApi.restore(patient.id)
      else await patientsApi.remove(patient.id)
      toast.success(`Patient ${patient.patient_id} ${kind === 'delete' ? 'permanently deleted' : kind === 'archive' ? 'archived' : 'restored'}.`)
      setSelected(s => { const n = new Map(s); n.delete(patient.id); return n })
      load()
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); throw e }
  }

  const archivedView = view === 'archived'

  return (
    <div className="dtl-page" style={{ maxWidth: 1600 }}>
      <PageHeader
        title="Patient management"
        subtitle={isSuperAdmin ? 'All patient records across the platform.' : 'Patients within your access scope.'}
        actions={can('patients.create') && (
          <Button variant="primary" onClick={() => setEditing(null)}>+ Register patient</Button>
        )}
      />

      {/* Filters */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        {canArchive && (
          <div style={{ display: 'flex', gap: 4, padding: 4, background: theme.color.surface,
                        border: `1px solid ${theme.color.border}`, borderRadius: theme.r.md }}>
            {(['active', 'archived'] as const).map(v => (
              <button key={v} onClick={() => { setView(v); setSelected(new Map()); reset() }} style={{
                padding: '6px 14px', borderRadius: 6, fontSize: 12.5, fontWeight: 600,
                background: view === v ? theme.color.primaryBg : 'transparent',
                color: view === v ? theme.color.primary : theme.color.text2,
              }}>{v === 'active' ? 'Active records' : 'Archived'}</button>
            ))}
          </div>
        )}
        <SearchInput value={search} onChange={v => { setSearch(v); reset() }} placeholder="Search ID, MRN, name, doctor…" />
        {canAssign && (
          <Select value={doctor} onChange={e => {
            setDoctor(e.target.value); reset()
            setParams(e.target.value ? { doctor: e.target.value } : {}, { replace: true })
          }} style={{ width: 220 }}>
            <option value="">All doctors</option>
            <option value="unassigned">⚠ Unassigned</option>
            {doctors.map(d => <option key={d.id} value={d.id}>Dr. {d.full_name}{d.is_active ? '' : ' (inactive)'}</option>)}
          </Select>
        )}
        <Select value={status} onChange={e => { setStatus(e.target.value); reset() }} style={{ width: 150 }}>
          <option value="">Any status</option>
          {['Alive', 'Inpatient', 'Outpatient', 'Discharged', 'Dead'].map(s => <option key={s}>{s}</option>)}
        </Select>
        <span style={{ fontSize: 12, color: theme.color.muted, marginLeft: 'auto' }}>
          {data ? `${data.count} record${data.count === 1 ? '' : 's'}` : ''}
        </span>
      </div>

      {/* Bulk bar */}
      {selected.size > 0 && canAssign && !archivedView && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', marginBottom: 10,
                      background: theme.color.primaryBg, borderRadius: theme.r.md, fontSize: 13, color: theme.color.primary, flexWrap: 'wrap' }}>
          <strong>{selected.size} selected</strong>
          <Button size="sm" variant="primary" onClick={() => setAssign([...selected.values()])}>Assign to doctor…</Button>
          <Button size="sm" variant="subtle" onClick={() => setSelected(new Map())}>Clear selection</Button>
        </div>
      )}

      <div style={{ background: theme.color.surface, border: `1px solid ${theme.color.border}`,
                    borderRadius: theme.r.lg, boxShadow: theme.shadow.sm, overflow: 'hidden' }}>
        {loading && !data ? <LoadingSpinner label="Loading patients…" /> : error ? (
          <div style={{ padding: 30, color: theme.color.danger, fontSize: 13 }}>{error}</div>
        ) : (
          <div style={{ overflowX: 'auto', opacity: loading ? 0.6 : 1, transition: 'opacity .15s' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr>
                {canAssign && !archivedView && (
                  <th style={{ ...TH, width: 34 }}>
                    <input type="checkbox" checked={allSel} onChange={toggleAll} aria-label="Select page" />
                  </th>
                )}
                <SortTH label="Patient ID" field="patient_id" ordering={ordering} onSort={setOrdering} />
                <SortTH label="Name" field="name" ordering={ordering} onSort={setOrdering} />
                <SortTH label="Age" field="age" ordering={ordering} onSort={setOrdering} />
                <SortTH label="Status" field="status" ordering={ordering} onSort={setOrdering} />
                <SortTH label="Assigned doctor" field="primary_doctor__last_name" ordering={ordering} onSort={setOrdering} />
                <SortTH label={archivedView ? 'Archived' : 'Registered'} field={archivedView ? 'updated_at' : 'created_at'} ordering={ordering} onSort={setOrdering} />
                <SortTH label="Updated" field="updated_at" ordering={ordering} onSort={setOrdering} />
                <th style={{ ...TH, textAlign: 'right' }}>Actions</th>
              </tr></thead>
              <tbody>
                {rows.map(p => (
                  <tr key={p.id} style={{ background: selected.has(p.id) ? 'var(--c-primary-bg)' : undefined }}>
                    {canAssign && !archivedView && (
                      <td style={TD}><input type="checkbox" checked={selected.has(p.id)} onChange={() => toggle(p)} aria-label={`Select ${p.name}`} /></td>
                    )}
                    <td style={{ ...TD, fontFamily: 'monospace', fontSize: 12 }}>{p.patient_id}</td>
                    <td style={{ ...TD, color: theme.color.text, fontWeight: 600 }}>{p.name}</td>
                    <td style={TD}>{p.age != null ? `${Math.round(p.age)}${p.sex_display ? ` · ${p.sex_display[0]}` : ''}` : '—'}</td>
                    <td style={TD}>{p.status || '—'}</td>
                    <td style={TD}>
                      {p.primary_doctor_name
                        ? <span style={{ color: theme.color.text }}>Dr. {p.primary_doctor_name}</span>
                        : <span style={{ color: theme.color.warning, fontWeight: 600 }}>Unassigned</span>}
                    </td>
                    <td style={TD}>{fmtDateTime(archivedView ? p.archived_at : p.created_at)}</td>
                    <td style={TD}>{fmtDateTime(p.updated_at)}</td>
                    <td style={{ ...TD, textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: 4 }}>
                        {!archivedView && <Button size="sm" onClick={() => navigate(`/patients/${p.id}`)}>View</Button>}
                        {!archivedView && canEditPatient && <Button size="sm" onClick={() => setEditing(p)}>Edit</Button>}
                        {!archivedView && canAssign && <Button size="sm" onClick={() => setAssign([p])}>Assign</Button>}
                        {!archivedView && canArchive && (
                          <Button size="sm" variant="subtle" style={{ color: theme.color.warning }}
                            onClick={() => setPending({ kind: 'archive', patient: p })}>Archive</Button>
                        )}
                        {archivedView && canArchive && (
                          <Button size="sm" onClick={() => setPending({ kind: 'restore', patient: p })}>Restore</Button>
                        )}
                        {archivedView && isSuperAdmin && (
                          <Button size="sm" variant="subtle" style={{ color: theme.color.danger }}
                            onClick={() => setPending({ kind: 'delete', patient: p })}>Delete</Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr><td colSpan={9} style={{ ...TD, textAlign: 'center', padding: 36, color: theme.color.muted }}>
                    {archivedView ? 'No archived patients.' : 'No patients match these filters.'}
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        {data && <Pager page={page} count={data.count} onPage={setPage} />}
      </div>

      <PatientFormModal open={editing !== undefined} patient={editing} onClose={() => setEditing(undefined)} onSaved={load} />

      {assign && (
        <AssignDoctorModal open patients={assign} onClose={() => setAssign(null)}
          onDone={() => { setSelected(new Map()); load() }} />
      )}

      <ConfirmDialog
        open={!!pending}
        onClose={() => setPending(null)}
        onConfirm={runPending}
        danger={pending?.kind !== 'restore'}
        title={pending?.kind === 'archive' ? 'Archive patient record?'
          : pending?.kind === 'restore' ? 'Restore patient record?' : 'Permanently delete patient?'}
        confirmLabel={pending?.kind === 'archive' ? 'Archive' : pending?.kind === 'restore' ? 'Restore' : 'Delete permanently'}
        typeToConfirm={pending?.kind === 'delete' ? pending.patient.patient_id : undefined}
        message={pending && (pending.kind === 'archive' ? (
          <><strong>{pending.patient.name}</strong> ({pending.patient.patient_id}) will be hidden from all patient lists,
            dashboards and doctors. No data is deleted and the record can be restored at any time.</>
        ) : pending.kind === 'restore' ? (
          <><strong>{pending.patient.name}</strong> will become visible again to authorised users.</>
        ) : (
          <>This <strong>irreversibly deletes</strong> {pending.patient.name} ({pending.patient.patient_id}) together with
            all labs, clinical events and appointments. The deletion is recorded in the activity log.</>
        ))}
      />
    </div>
  )
}
