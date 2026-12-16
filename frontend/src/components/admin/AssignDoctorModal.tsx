import { useEffect, useState } from 'react'
import Modal from '../ui/Modal'
import { Button, Field, Input, Select, fmtDateTime } from '../ui/Form'
import { adminApi, type DoctorOption } from '../../api/admin'
import { patientsApi, type PatientAssignment } from '../../api/patients'
import { useToast } from '../../contexts/ToastContext'
import { theme } from '../../styles/theme'

export interface AssignTarget {
  id:                   number
  patient_id:           string
  name:                 string
  primary_doctor?:      number | null
  primary_doctor_name?: string | null
}

interface Props {
  open:     boolean
  patients: AssignTarget[]
  onClose:  () => void
  onDone:   () => void
}

/** Assign / reassign one or many patients to a doctor, with history for a single patient. */
export default function AssignDoctorModal({ open, patients, onClose, onDone }: Props) {
  const toast = useToast()
  const single = patients.length === 1 ? patients[0] : null
  const [doctors, setDoctors] = useState<DoctorOption[]>([])
  const [doctorId, setDoctorId] = useState('')
  const [note, setNote] = useState('')
  const [history, setHistory] = useState<PatientAssignment[] | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setNote('')
    setDoctorId(single?.primary_doctor ? String(single.primary_doctor) : '')
    adminApi.doctors().then(setDoctors).catch(e => toast.error(e.message))
    setHistory(null)
    if (single) patientsApi.assignments(single.id).then(setHistory).catch(() => setHistory([]))
  }, [open, single?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const unchanged = !!single && String(single.primary_doctor ?? '') === doctorId

  async function submit() {
    const target = doctorId ? Number(doctorId) : null
    const doc = doctors.find(d => d.id === target)
    setBusy(true)
    try {
      if (single) {
        await patientsApi.assign(single.id, target, note)
        toast.success(target ? `${single.name} assigned to Dr. ${doc?.full_name}.` : `${single.name} is now unassigned.`)
      } else {
        const r = await patientsApi.bulkAssign(patients.map(p => p.id), target, note)
        toast.success(`${r.updated} of ${r.total} patients ${target ? `assigned to Dr. ${doc?.full_name}` : 'unassigned'}.`)
      }
      onDone(); onClose()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally { setBusy(false) }
  }

  return (
    <Modal open={open} onClose={onClose} width={560}
      title={single ? 'Assign doctor' : `Assign ${patients.length} patients`}
      subtitle={single ? `${single.patient_id} · ${single.name}` : 'All selected patients will be assigned to the same doctor.'}
      footer={<>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" onClick={submit} disabled={busy || unchanged}>
          {busy ? 'Saving…' : doctorId ? 'Assign' : 'Unassign'}
        </Button>
      </>}
    >
      {single && (
        <div style={{ fontSize: 13, color: theme.color.text2, marginBottom: 14 }}>
          Currently: <strong style={{ color: theme.color.text }}>
            {single.primary_doctor_name ? `Dr. ${single.primary_doctor_name}` : 'Unassigned'}
          </strong>
        </div>
      )}
      <div style={{ display: 'grid', gap: 14 }}>
        <Field label="Doctor">
          <Select value={doctorId} onChange={e => setDoctorId(e.target.value)} autoFocus>
            <option value="">— Unassigned —</option>
            {doctors.map(d => (
              <option key={d.id} value={d.id}>
                Dr. {d.full_name}{d.specialty ? ` · ${d.specialty}` : ''} — {d.patient_count ?? 0} patients
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Note (optional)" hint="Stored in the assignment history and the activity log">
          <Input value={note} onChange={e => setNote(e.target.value)} maxLength={255}
            placeholder="e.g. Transferred for hepatology follow-up" />
        </Field>
      </div>

      {single && (
        <div style={{ marginTop: 20 }}>
          <div style={{ fontSize: 10.5, fontWeight: 700, color: theme.color.muted, textTransform: 'uppercase',
                        letterSpacing: '0.07em', marginBottom: 8 }}>Assignment history</div>
          {history === null ? (
            <div style={{ fontSize: 12, color: theme.color.muted }}>Loading…</div>
          ) : history.length === 0 ? (
            <div style={{ fontSize: 12, color: theme.color.muted }}>No assignments recorded.</div>
          ) : (
            <ol style={{ listStyle: 'none', borderLeft: `2px solid ${theme.color.border}`, paddingLeft: 14 }}>
              {history.map(h => (
                <li key={h.id} style={{ position: 'relative', paddingBottom: 10 }}>
                  <span style={{ position: 'absolute', left: -20, top: 4, width: 10, height: 10, borderRadius: '50%',
                                 background: h.ended_at ? theme.color.border : theme.color.primary }} />
                  <div style={{ fontSize: 13, color: theme.color.text, fontWeight: h.ended_at ? 400 : 600 }}>
                    {h.doctor_name ? `Dr. ${h.doctor_name}` : 'Deleted account'}
                    {!h.ended_at && <span style={{ marginLeft: 6, fontSize: 11, color: theme.color.primary }}>current</span>}
                  </div>
                  <div style={{ fontSize: 11.5, color: theme.color.muted }}>
                    {fmtDateTime(h.assigned_at)}{h.ended_at ? ` → ${fmtDateTime(h.ended_at)}` : ''}
                    {' · by '}{h.assigned_by_name ?? 'System'}
                  </div>
                  {h.note && <div style={{ fontSize: 12, color: theme.color.text2, marginTop: 2 }}>“{h.note}”</div>}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </Modal>
  )
}
