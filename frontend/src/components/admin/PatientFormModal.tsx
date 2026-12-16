import { useEffect, useState } from 'react'
import Modal from '../ui/Modal'
import { Button, Field, FormGrid, Input, Select, SectionLabel } from '../ui/Form'
import { patientsApi, type PatientInput } from '../../api/patients'
import { adminApi, type DoctorOption } from '../../api/admin'
import { ApiError } from '../../api/client'
import { usePermissions } from '../../hooks/usePermissions'
import { useToast } from '../../contexts/ToastContext'
import { TRANSPLANT_PROGRAMS, GRAFT_LABELS, DONOR_LABELS } from '../../config/transplantPrograms'
import { theme } from '../../styles/theme'
import type { WLTPatient } from '../../types'

// Field groups mirror core/patients/serializers.py (DEMOGRAPHIC_FIELDS / CLINICAL_FIELDS)
const DEMO_KEYS = [
  'patient_id', 'mrn', 'name', 'first_name', 'last_name', 'date_of_birth', 'sex', 'age',
  'blood_type', 'nationality', 'phone', 'address',
  'emergency_contact_name', 'emergency_contact_phone', 'emergency_contact_relation',
  'insurance_provider', 'insurance_number', 'admission_date', 'discharge_date',
] as const
const CLIN_KEYS = [
  'status', 'transplant_program', 'graft_type', 'donor_type', 'operation_date',
  'last_followup_date', 'date_of_death',
  'meld_score', 'child_pugh_score', 'child_pugh_category', 'bmi',
  'surgeon', 'transplant_center', 'preop_complications',
] as const
const NUMERIC = new Set(['sex', 'age', 'meld_score', 'child_pugh_score', 'bmi'])

type Form = Record<string, string>

function toForm(p: Record<string, unknown> | null): Form {
  const f: Form = {}
  for (const k of [...DEMO_KEYS, ...CLIN_KEYS]) {
    const v = p?.[k]
    f[k] = v == null ? '' : String(v)
  }
  if (!p) {
    f.transplant_program = 'WHOLE_LIVER'; f.graft_type = 'WHOLE'; f.donor_type = 'UNKNOWN'
  }
  return f
}

function toPayload(form: Form, keys: readonly string[], original: Form | null): PatientInput {
  const out: PatientInput = {}
  for (const k of keys) {
    if (original && form[k] === original[k]) continue      // PATCH only what changed
    const raw = form[k].trim()
    if (NUMERIC.has(k)) out[k] = raw === '' ? null : Number(raw)
    else if (k.endsWith('_date') || k === 'date_of_birth') out[k] = raw === '' ? null : raw
    else out[k] = raw
  }
  return out
}

interface Props {
  open:     boolean
  patient?: WLTPatient | null   // null/undefined → create
  onClose:  () => void
  onSaved:  (p: WLTPatient) => void
}

export default function PatientFormModal({ open, patient, onClose, onSaved }: Props) {
  const { can } = usePermissions()
  const toast = useToast()
  const isEdit = !!patient
  const [form, setForm]         = useState<Form>(toForm(null))
  const [original, setOriginal] = useState<Form | null>(null)
  const [doctors, setDoctors]   = useState<DoctorOption[]>([])
  const [doctorId, setDoctorId] = useState('')
  const [errors, setErrors]     = useState<Record<string, string>>({})
  const [busy, setBusy]         = useState(false)
  const [loading, setLoading]   = useState(false)

  const canDemo = isEdit ? can('patients.edit_demographics') : can('patients.create')
  const canClin = can('patients.edit_clinical')
  const canViewClin = can('patients.view_clinical')
  const canAssign = !isEdit && can('patients.assign')

  useEffect(() => {
    if (!open) return
    setErrors({})
    if (patient) {
      setLoading(true)
      patientsApi.get(patient.id)
        .then(full => { const f = toForm(full as unknown as Record<string, unknown>); setForm(f); setOriginal(f) })
        .catch(e => toast.error(String(e.message ?? e)))
        .finally(() => setLoading(false))
    } else {
      setForm(toForm(null)); setOriginal(null); setDoctorId('')
    }
    if (canAssign) adminApi.doctors().then(setDoctors).catch(() => setDoctors([]))
  }, [open, patient?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: string) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [k]: e.target.value }))

  async function submit() {
    const payload: PatientInput = {
      ...(canDemo ? toPayload(form, DEMO_KEYS, original) : {}),
      ...(canClin ? toPayload(form, CLIN_KEYS, original) : {}),
    }
    if (!isEdit && !form.name.trim() && !form.first_name.trim() && !form.last_name.trim()) {
      setErrors({ name: 'Enter the patient’s name.' }); return
    }
    if (isEdit && Object.keys(payload).length === 0) { onClose(); return }
    if (canAssign && doctorId) payload.primary_doctor = Number(doctorId)

    setBusy(true); setErrors({})
    try {
      const saved = isEdit ? await patientsApi.update(patient!.id, payload) : await patientsApi.create(payload)
      toast.success(isEdit ? `Patient ${saved.patient_id} updated.` : `Patient ${saved.patient_id} registered.`)
      onSaved(saved); onClose()
    } catch (e) {
      if (e instanceof ApiError) setErrors(e.fields)
      toast.error(e instanceof Error ? e.message : String(e))
    } finally { setBusy(false) }
  }

  const inp = (k: string, label: string, opts: { type?: string; span?: 1 | 2; hint?: string; disabled?: boolean } = {}) => (
    <Field label={label} error={errors[k]} span={opts.span} hint={opts.hint}>
      <Input type={opts.type ?? 'text'} value={form[k]} onChange={set(k)} disabled={opts.disabled}
        step={opts.type === 'number' ? 'any' : undefined} />
    </Field>
  )

  return (
    <Modal open={open} onClose={onClose} width={760}
      title={isEdit ? `Edit patient · ${patient!.patient_id}` : 'Register new patient'}
      subtitle={isEdit ? patient!.name : 'Fields you are not permitted to change are read-only.'}
      footer={<>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" onClick={submit} disabled={busy || loading || (!canDemo && !canClin)}>
          {busy ? 'Saving…' : isEdit ? 'Save changes' : 'Register patient'}
        </Button>
      </>}
    >
      {loading ? <div style={{ padding: 30, textAlign: 'center', color: theme.color.muted }}>Loading…</div> : (<>
        <SectionLabel>Identity &amp; demographics {!canDemo && '· read-only'}</SectionLabel>
        <FormGrid>
          {inp('first_name', 'First name', { disabled: !canDemo })}
          {inp('last_name', 'Last name', { disabled: !canDemo })}
          {inp('name', 'Display name', { disabled: !canDemo, hint: 'Defaults to first + last name' })}
          {inp('patient_id', 'Patient ID', { disabled: !canDemo, hint: isEdit ? undefined : 'Leave blank to auto-generate' })}
          {inp('mrn', 'Medical record no.', { disabled: !canDemo })}
          {inp('date_of_birth', 'Date of birth', { type: 'date', disabled: !canDemo })}
          <Field label="Sex" error={errors.sex}>
            <Select value={form.sex} onChange={set('sex')} disabled={!canDemo}>
              <option value="">—</option><option value="1">Male</option><option value="2">Female</option>
            </Select>
          </Field>
          {inp('age', 'Age', { type: 'number', disabled: !canDemo })}
          <Field label="Blood type" error={errors.blood_type}>
            <Select value={form.blood_type} onChange={set('blood_type')} disabled={!canDemo}>
              <option value="">—</option>
              {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map(b => <option key={b}>{b}</option>)}
            </Select>
          </Field>
          {inp('nationality', 'Nationality', { disabled: !canDemo })}
        </FormGrid>

        <SectionLabel>Contact, emergency &amp; insurance</SectionLabel>
        <FormGrid>
          {inp('phone', 'Phone', { disabled: !canDemo })}
          {inp('address', 'Address', { disabled: !canDemo })}
          {inp('emergency_contact_name', 'Emergency contact', { disabled: !canDemo })}
          {inp('emergency_contact_phone', 'Emergency phone', { disabled: !canDemo })}
          {inp('emergency_contact_relation', 'Relation', { disabled: !canDemo })}
          {inp('insurance_provider', 'Insurance provider', { disabled: !canDemo })}
          {inp('insurance_number', 'Insurance no.', { disabled: !canDemo })}
          {inp('admission_date', 'Admission date', { type: 'date', disabled: !canDemo })}
          {inp('discharge_date', 'Discharge date', { type: 'date', disabled: !canDemo })}
        </FormGrid>

        {(canClin || (isEdit && canViewClin)) && (<>
          <SectionLabel>Clinical {!canClin && '· read-only'}</SectionLabel>
          <FormGrid>
            <Field label="Status" error={errors.status}>
              <Select value={form.status} onChange={set('status')} disabled={!canClin}>
                <option value="">—</option>
                {['Alive', 'Inpatient', 'Outpatient', 'Discharged', 'Dead'].map(s => <option key={s}>{s}</option>)}
              </Select>
            </Field>
            <Field label="Transplant program" error={errors.transplant_program}>
              <Select value={form.transplant_program} onChange={set('transplant_program')} disabled={!canClin}>
                {Object.values(TRANSPLANT_PROGRAMS).map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
              </Select>
            </Field>
            <Field label="Graft type" error={errors.graft_type}>
              <Select value={form.graft_type} onChange={set('graft_type')} disabled={!canClin}>
                {Object.entries(GRAFT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
            <Field label="Donor type" error={errors.donor_type}>
              <Select value={form.donor_type} onChange={set('donor_type')} disabled={!canClin}>
                {Object.entries(DONOR_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
            {inp('operation_date', 'Operation date', { type: 'date', disabled: !canClin })}
            {inp('last_followup_date', 'Last follow-up (known alive)', { type: 'date', disabled: !canClin })}
            {inp('date_of_death', 'Date of death', { type: 'date', disabled: !canClin || form.status !== 'Dead', hint: form.status !== 'Dead' ? 'Requires status “Dead”' : undefined })}
            {inp('meld_score', 'MELD score', { type: 'number', disabled: !canClin, hint: '6 – 40' })}
            {inp('child_pugh_score', 'Child-Pugh score', { type: 'number', disabled: !canClin, hint: '5 – 15' })}
            <Field label="Child-Pugh class" error={errors.child_pugh_category}>
              <Select value={form.child_pugh_category} onChange={set('child_pugh_category')} disabled={!canClin}>
                <option value="">—</option><option>A</option><option>B</option><option>C</option>
              </Select>
            </Field>
            {inp('bmi', 'BMI', { type: 'number', disabled: !canClin })}
            {inp('surgeon', 'Surgeon', { disabled: !canClin })}
            {inp('transplant_center', 'Transplant center', { disabled: !canClin })}
            {inp('preop_complications', 'Pre-op complications', { disabled: !canClin, span: 2 })}
          </FormGrid>
        </>)}

        {canAssign && (<>
          <SectionLabel>Assignment</SectionLabel>
          <FormGrid>
            <Field label="Assigned doctor" error={errors.primary_doctor} hint="Can be changed later from Assign">
              <Select value={doctorId} onChange={e => setDoctorId(e.target.value)}>
                <option value="">Unassigned</option>
                {doctors.map(d => <option key={d.id} value={d.id}>
                  Dr. {d.full_name}{d.specialty ? ` · ${d.specialty}` : ''} ({d.patient_count ?? 0})
                </option>)}
              </Select>
            </Field>
          </FormGrid>
        </>)}
      </>)}
    </Modal>
  )
}
