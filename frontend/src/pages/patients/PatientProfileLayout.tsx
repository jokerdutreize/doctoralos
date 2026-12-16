import { useEffect, useState } from 'react'
import { useParams, Routes, Route, Navigate, NavLink, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { usePatient } from '../../contexts/PatientContext'
import { patientsApi } from '../../api/patients'
import { theme } from '../../styles/theme'
import LoadingSpinner from '../../components/ui/LoadingSpinner'
import PatientFormModal from '../../components/admin/PatientFormModal'
import AssignDoctorModal from '../../components/admin/AssignDoctorModal'
import ConfirmDialog from '../../components/ui/ConfirmDialog'
import { Button } from '../../components/ui/Form'
import { usePermissions } from '../../hooks/usePermissions'
import { useToast } from '../../contexts/ToastContext'
import type { WLTPatient } from '../../types'
import { childPughBadge } from '../../utils/childPugh'
import DataQualityPanel from '../../components/patients/DataQualityPanel'
import SimulatedOnly from '../../components/ui/SimulatedData'

import Overview    from './Overview'
import Labs        from './Labs'
import Medication  from './Medication'
import Imaging     from './Imaging'
import AI          from './AI'
import MedicalHistory from './MedicalHistory'
import RiskTab     from './RiskTab'
import PatientResearch from './Research'
import Documents   from './Documents'


export default function PatientProfileLayout() {
  const { id }              = useParams<{ id: string }>()
  const { selected, setSelected } = usePatient()
  const { t } = useTranslation()
  const navigate = useNavigate()
  const toast = useToast()
  const { can, canEditPatient } = usePermissions()
  const canViewClinical = can('patients.view_clinical')
  // Errors are tagged with the patient id they belong to, so navigating to
  // another patient never shows a stale error and no reset is needed.
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null)
  const loadError = failed && failed.id === id ? failed.message : null
  const [editing, setEditing]     = useState(false)
  const [assigning, setAssigning] = useState(false)
  const [archiving, setArchiving] = useState(false)

  const refresh = () => id && patientsApi.get(id).then(setSelected).catch(() => {})

  const TABS = [
    { path: 'overview',   label: t('profile.tabOverview')   },
    { path: 'labs',       label: t('profile.tabLabs')       },
    { path: 'medication', label: t('profile.tabMedication') },
    { path: 'imaging',    label: t('profile.tabImaging')    },
    { path: 'medical-history', label: t('profile.tabMedicalHistory') },
    { path: 'risk-prediction', label: t('profile.tabRisk')    },
    { path: 'ai-insights', label: t('profile.tabAi')        },
    { path: 'research',   label: t('profile.tabResearch')   },
    { path: 'documents',  label: t('profile.tabDocuments')  },
  ]

  useEffect(() => {
    if (!id) return
    // Always fetch the detail record: list rows lack fields (and the server
    // decides what this user may see).
    patientsApi.get(id).then(setSelected).catch((e: Error) => setFailed({ id, message: e.message }))
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (loadError) {
    return (
      <div style={{ padding: '80px 28px', textAlign: 'center' }}>
        <div style={{ fontSize: 18, fontWeight: 700, color: theme.color.text }}>Patient unavailable</div>
        <div style={{ fontSize: 13, color: theme.color.text2, margin: '6px 0 16px' }}>
          This record does not exist, has been archived, or is not assigned to you.
        </div>
        <Button onClick={() => navigate('/patients')}>Back to patients</Button>
      </div>
    )
  }

  if (!selected || String(selected.id) !== id) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '50vh' }}>
        <LoadingSpinner label={t('profile.loadingPatient')} />
      </div>
    )
  }

  const p        = selected
  const cp       = childPughBadge(p.child_pugh_category)
  const initials = p.name.split(' ').filter(Boolean).slice(0, 2).map(n => n[0]).join('').toUpperCase()

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100%' }}>

      {/* ── Patient header ─────────────────────────────────────────────────── */}
      <div className="dtl-profile-header" style={{
        background: theme.color.surface,
        borderBottom: `1px solid ${theme.color.border}`,
        padding: '16px 28px 0',
        flexShrink: 0,
      }}>
        {/* Identity row */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px 16px', paddingBottom: 14, flexWrap: 'wrap' }}>
          <div style={{
            width: 48, height: 48, borderRadius: '50%', flexShrink: 0,
            background: `linear-gradient(135deg, ${theme.color.primary}, ${theme.color.accent})`,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 18, fontWeight: 700, color: '#fff',
          }}>
            {initials}
          </div>

          <div style={{ flex: '1 1 220px', minWidth: 0 }}>
            <div style={{ fontSize: 18, fontWeight: 700, color: theme.color.text, lineHeight: 1.2 }}>
              {p.name}
            </div>
            <div style={{ fontSize: 12, color: theme.color.text2, marginTop: 3, display: 'flex', gap: '2px 10px', flexWrap: 'wrap' }}>
              <span>{p.patient_id}</span>
              {p.age != null && <><span style={{ color: theme.color.border }}>·</span><span>{p.age} y/o</span></>}
              {p.sex_display && <><span style={{ color: theme.color.border }}>·</span><span>{p.sex_display}</span></>}
              {p.operation_date && <><span style={{ color: theme.color.border }}>·</span><span>Tx {p.operation_date}</span></>}
            </div>
          </div>

          {/* Badges */}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0, flexWrap: 'wrap' }}>
            {p.meld_score != null && (
              <span style={{
                padding: '4px 10px', borderRadius: 999, fontSize: 12, fontWeight: 700,
                background: p.meld_score >= 25 ? '#FFEBEE' : p.meld_score >= 15 ? '#FFF3E0' : '#E8F5E9',
                color:      p.meld_score >= 25 ? '#C62828' : p.meld_score >= 15 ? '#E65100' : '#2E7D32',
              }}>
                MELD {p.meld_score.toFixed(0)}
              </span>
            )}
            {p.child_pugh_category && (
              <span style={{
                padding: '4px 10px', borderRadius: 999, fontSize: 12, fontWeight: 700,
                background: cp.bg, color: cp.color,
              }}>
                CP-{cp.text}
              </span>
            )}
            <span style={{
              padding: '4px 10px', borderRadius: 999, fontSize: 12, fontWeight: 600,
              background: p.status === 'Alive' ? '#E8F5E920' : '#FF000012',
              color:      p.status === 'Alive' ? theme.color.success : theme.color.danger,
              border:     `1px solid ${p.status === 'Alive' ? theme.color.success + '40' : theme.color.danger + '40'}`,
            }}>
              {p.status || 'Unknown'}
            </span>
          </div>
        </div>

        {/* Assignment + permission-gated actions */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', paddingBottom: 12, fontSize: 12.5, color: theme.color.text2 }}>
          <span>
            Assigned doctor:{' '}
            {p.primary_doctor_name
              ? <strong style={{ color: theme.color.text }}>Dr. {p.primary_doctor_name}</strong>
              : <strong style={{ color: theme.color.warning }}>Unassigned</strong>}
          </span>
          <span style={{ flex: 1 }} />
          {canEditPatient && <Button size="sm" onClick={() => setEditing(true)}>Edit details</Button>}
          {can('patients.assign') && <Button size="sm" onClick={() => setAssigning(true)}>{p.primary_doctor ? 'Reassign' : 'Assign doctor'}</Button>}
          {can('patients.archive') && (
            <Button size="sm" variant="subtle" style={{ color: theme.color.warning }} onClick={() => setArchiving(true)}>Archive</Button>
          )}
        </div>

        {/* ── Tab bar ──────────────────────────────────────────────────────── */}
        <nav className="dtl-tabbar" style={{ display: 'flex', gap: 0, overflowX: 'auto', scrollbarWidth: 'thin' }}>
          {canViewClinical && TABS.map(tab => (
            <NavLink
              key={tab.path}
              to={`/patients/${id}/${tab.path}`}
              end
              style={({ isActive }) => ({
                padding: '10px 18px',
                fontSize: 13, fontWeight: isActive ? 600 : 400,
                color: isActive ? theme.color.primary : theme.color.text2,
                borderBottom: `2px solid ${isActive ? theme.color.primary : 'transparent'}`,
                textDecoration: 'none',
                transition: 'all .12s',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              })}
            >
              {tab.label}
            </NavLink>
          ))}
        </nav>
      </div>

      {/* ── Tab content ────────────────────────────────────────────────────── */}
      <PatientFormModal open={editing} patient={p} onClose={() => setEditing(false)}
        onSaved={() => { refresh() }} />
      {assigning && (
        <AssignDoctorModal open patients={[p]} onClose={() => setAssigning(false)} onDone={() => { refresh() }} />
      )}
      <ConfirmDialog open={archiving} onClose={() => setArchiving(false)} danger confirmLabel="Archive"
        title="Archive patient record?"
        message={<><strong>{p.name}</strong> ({p.patient_id}) will be hidden from patient lists and dashboards.
          Nothing is deleted; an administrator can restore it from Patient Management.</>}
        onConfirm={async () => {
          try {
            await patientsApi.archive(p.id)
            toast.success(`Patient ${p.patient_id} archived.`)
            setSelected(null)
            navigate('/patients')
          } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); throw e }
        }}
      />

      <div style={{ flex: 1, overflow: 'auto' }}>
        {canViewClinical && (
          <DataQualityPanel key={p.id} patient={p} canResolve={can('patients.edit_clinical')} onResolved={() => { refresh() }} />
        )}
        {!canViewClinical ? <DemographicsPanel p={p} /> : (
        <Routes>
          <Route index element={<Navigate to={`/patients/${id}/overview`} replace />} />
          <Route path="overview"   element={<Overview />} />
          <Route path="labs"       element={<Labs />} />
          <Route path="medication" element={<SimulatedOnly title="Medication" reason="No prescriptions are recorded in this system; this tab showed generated medications and tacrolimus levels."><Medication /></SimulatedOnly>} />
          <Route path="imaging"    element={<SimulatedOnly title="Imaging" reason="No imaging studies are recorded in this system; this tab showed generated studies."><Imaging /></SimulatedOnly>} />
          <Route path="medical-history" element={<MedicalHistory />} />
          <Route path="risk-prediction" element={<RiskTab />} />
          <Route path="ai-insights" element={<AI />} />
          <Route path="ai"         element={<Navigate to={`/patients/${id}/ai-insights`} replace />} />
          <Route path="research"   element={<PatientResearch />} />
          <Route path="documents"  element={<Documents />} />
          <Route path="*"          element={<Navigate to={`/patients/${id}/overview`} replace />} />
        </Routes>
        )}
      </div>
    </div>
  )
}

/** Shown to users without clinical access (e.g. receptionists). */
function DemographicsPanel({ p }: { p: WLTPatient }) {
  const r = p as unknown as Record<string, unknown>
  const rows: [string, string][] = [
    ['Patient ID', 'patient_id'], ['MRN', 'mrn'], ['Date of birth', 'date_of_birth'], ['Sex', 'sex_display'],
    ['Age', 'age'], ['Blood type', 'blood_type'], ['Nationality', 'nationality'], ['Phone', 'phone'],
    ['Address', 'address'], ['Emergency contact', 'emergency_contact_name'],
    ['Emergency phone', 'emergency_contact_phone'], ['Relation', 'emergency_contact_relation'],
    ['Insurance', 'insurance_provider'], ['Insurance no.', 'insurance_number'],
    ['Admission', 'admission_date'], ['Discharge', 'discharge_date'],
  ]
  return (
    <div className="dtl-page">
      <div style={{ background: theme.color.surface, border: `1px solid ${theme.color.border}`, borderRadius: theme.r.lg,
                    padding: 20, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
        {rows.map(([label, key]) => (
          <div key={key}>
            <div style={{ fontSize: 11, color: theme.color.muted, fontWeight: 600 }}>{label}</div>
            <div style={{ fontSize: 13.5, color: theme.color.text, marginTop: 2 }}>{r[key] != null && r[key] !== '' ? String(r[key]) : '—'}</div>
          </div>
        ))}
      </div>
      <div style={{ fontSize: 12, color: theme.color.muted, marginTop: 10 }}>
        Clinical records are not available for your role.
      </div>
    </div>
  )
}
