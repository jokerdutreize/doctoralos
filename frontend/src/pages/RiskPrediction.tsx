import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { patientsApi } from '../api/patients'
import { usePatient } from '../contexts/PatientContext'
import { theme } from '../styles/theme'
import Card from '../components/ui/Card'
import LoadingSpinner from '../components/ui/LoadingSpinner'
import { SearchInput } from '../components/ui/Form'
import type { WLTPatient } from '../types'

/*
 * Legacy /risk entry point. Risk prediction is patient-specific and is shown
 * in the patient profile (/patients/:id/risk-prediction); this page only
 * picks the patient and forwards there.
 */
// ── Empty state: choose a patient (search is scoped server-side) ─────────────
export default function RiskPrediction() {
  const { selected, setSelected } = usePatient()
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [results, setResults] = useState<WLTPatient[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!selected) return
    navigate(`/patients/${selected.id}/risk-prediction`, { replace: true })
  }, [selected, navigate])

  useEffect(() => {
    const t = setTimeout(() => {
      patientsApi.search(q).then(r => { setResults(r.results.slice(0, 12)); setError(null) })
        .catch(e => setError(e.message))
    }, q ? 250 : 0)
    return () => clearTimeout(t)
  }, [q])

  return (
    <div className="dtl-page" style={{ maxWidth: 760 }}>
      <h1 style={{ fontSize: 22, fontWeight: 700, color: theme.color.text, margin: 0 }}>Risk Prediction</h1>
      <div style={{ fontSize: 13, color: theme.color.text2, margin: '4px 0 18px' }}>
        Risk prediction now lives in each patient's profile. Select a patient to open their Risk Prediction tab — only patients you are authorised to access are listed.
      </div>
      <Card>
        <div style={{ display: 'flex', marginBottom: 12 }}>
          <SearchInput value={q} onChange={setQ} placeholder="Search by name or patient ID…" />
        </div>
        {error ? <div style={{ color: theme.color.danger, fontSize: 13 }}>{error}</div>
          : results === null ? <LoadingSpinner size={28} />
          : results.length === 0 ? <div style={{ fontSize: 13, color: theme.color.muted, padding: 12 }}>No matching patients.</div>
          : (
            <div style={{ display: 'grid', gap: 4 }}>
              {results.map(p => (
                <button key={p.id} onClick={() => { setSelected(p); navigate(`/patients/${p.id}/risk-prediction`) }} style={{
                  display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', borderRadius: theme.r.sm,
                  textAlign: 'left', border: `1px solid ${theme.color.border}`, background: theme.color.surface,
                }}>
                  <span style={{ fontFamily: 'monospace', fontSize: 12, color: theme.color.muted }}>{p.patient_id}</span>
                  <span style={{ fontWeight: 600, color: theme.color.text, fontSize: 13 }}>{p.name}</span>
                  {p.meld_score != null && <span style={{ marginLeft: 'auto', fontSize: 12, color: theme.color.text2 }}>MELD {p.meld_score.toFixed(0)}</span>}
                </button>
              ))}
            </div>
          )}
      </Card>
    </div>
  )
}
