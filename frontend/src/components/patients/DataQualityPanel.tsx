import { useState } from 'react'
import { theme } from '../../styles/theme'
import { Button, Select } from '../ui/Form'
import { patientsApi } from '../../api/patients'
import { useToast } from '../../contexts/ToastContext'
import type { DataQualityFlag, WLTPatient } from '../../types'

const FIELD_LABEL: Record<string, string> = {
  child_pugh_category: 'Child-Pugh class', child_pugh_score: 'Child-Pugh score', meld_score: 'MELD score',
  bmi: 'BMI', cold_ischemia_time: 'Cold ischemia time', warm_ischemia_time: 'Warm ischemia time',
}
const label = (f: string) => FIELD_LABEL[f] ?? f.replace(/_/g, ' ')

type Resolution = 'confirmed' | 'corrected' | 'dismissed'
const RESOLUTIONS: { value: Resolution; text: string }[] = [
  { value: 'confirmed', text: 'Confirmed: the recorded value is correct' },
  { value: 'corrected', text: 'Corrected: I edited the record after checking the source' },
  { value: 'dismissed', text: 'Dismissed: not a real issue' },
]

/**
 * Open data-quality flags on a patient record. Flags never change the record:
 * resolving one only documents what a clinician verified. Corrections are made
 * through "Edit details" and recorded in the audit log.
 */
export default function DataQualityPanel({ patient, canResolve, onResolved }:
  { patient: WLTPatient; canResolve: boolean; onResolved: () => void }) {
  const flags = patient.data_quality_flags ?? []
  const [open, setOpen] = useState(false)
  if (!flags.length) return null
  const errors = flags.filter(f => f.severity === 'error').length
  const tone = errors ? { bg: 'var(--c-danger-bg)', fg: theme.color.danger } : { bg: 'var(--c-warning-bg)', fg: theme.color.warning }

  return (
    <div className="dtl-page" style={{ paddingBottom: 0 }}>
      <div style={{ border: `1px solid ${tone.fg}40`, background: tone.bg, borderRadius: theme.r.md, padding: '10px 14px' }}>
        <button onClick={() => setOpen(o => !o)} aria-expanded={open}
          style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 8, textAlign: 'left', color: tone.fg, fontWeight: 700, fontSize: 13 }}>
          <span aria-hidden>⚠</span>
          <span style={{ flex: 1 }}>
            {flags.length} value{flags.length > 1 ? 's' : ''} require{flags.length > 1 ? '' : 's'} verification
            {errors > 0 && ` (${errors} flagged as incorrect)`}
          </span>
          <span style={{ fontSize: 12 }}>{open ? 'Hide ▾' : 'Review ▸'}</span>
        </button>
        {open && (
          <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 12, color: theme.color.text2 }}>
              The recorded values are kept unchanged. Values flagged as incorrect are left out of risk scores and
              research analyses until resolved. To correct a value, use <strong>Edit details</strong>, then mark the flag corrected.
            </div>
            {flags.map(f => <FlagRow key={f.id} flag={f} patientId={patient.id} canResolve={canResolve} onResolved={onResolved} />)}
          </div>
        )}
      </div>
    </div>
  )
}

function FlagRow({ flag, patientId, canResolve, onResolved }:
  { flag: DataQualityFlag; patientId: number; canResolve: boolean; onResolved: () => void }) {
  const toast = useToast()
  const [resolving, setResolving] = useState(false)
  const [status, setStatus] = useState<Resolution>('confirmed')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit() {
    setBusy(true)
    try {
      await patientsApi.resolveFlag(patientId, flag.id, status, note.trim())
      toast.success(`${label(flag.field)}: flag marked ${status}.`)
      onResolved()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally { setBusy(false) }
  }

  return (
    <div style={{ background: theme.color.surface, border: `1px solid ${theme.color.border}`, borderRadius: theme.r.sm, padding: '10px 12px', fontSize: 12.5 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'baseline' }}>
        <strong style={{ color: theme.color.text }}>{label(flag.field)}</strong>
        <span style={{ fontSize: 10.5, fontWeight: 700, padding: '1px 7px', borderRadius: 999,
                       background: flag.severity === 'error' ? 'var(--c-danger-bg)' : 'var(--c-warning-bg)',
                       color: flag.severity === 'error' ? theme.color.danger : theme.color.warning }}>
          {flag.severity === 'error' ? 'Incorrect' : 'Check'}
        </span>
        <span style={{ color: theme.color.text2 }}>
          recorded <strong>{flag.recorded_value || '—'}</strong>
          {flag.source_value && <> · original source file <strong>{flag.source_value}</strong></>}
        </span>
        <span style={{ flex: 1 }} />
        {canResolve && !resolving && <Button size="sm" onClick={() => setResolving(true)}>Resolve</Button>}
      </div>
      <div style={{ color: theme.color.text2, marginTop: 4, lineHeight: 1.5 }}>{flag.description}</div>
      {resolving && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
          <Select value={status} onChange={e => setStatus(e.target.value as Resolution)} aria-label="Resolution">
            {RESOLUTIONS.map(r => <option key={r.value} value={r.value}>{r.text}</option>)}
          </Select>
          <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} aria-label="Verification note"
            placeholder="Required: what you checked (e.g. operative report, lab system) and the outcome"
            style={{ width: '100%', boxSizing: 'border-box', fontSize: 12.5, padding: 8, borderRadius: theme.r.sm,
                     border: `1px solid ${theme.color.border}`, fontFamily: 'inherit', resize: 'vertical' }} />
          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
            <Button size="sm" variant="subtle" onClick={() => setResolving(false)} disabled={busy}>Cancel</Button>
            <Button size="sm" variant="primary" onClick={submit} disabled={busy || !note.trim()}>Save resolution</Button>
          </div>
        </div>
      )}
    </div>
  )
}
