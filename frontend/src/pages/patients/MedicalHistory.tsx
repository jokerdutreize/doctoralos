import { useParams } from 'react-router-dom'
import { useFetch } from '../../hooks/useFetch'
import { patientsApi, type MedicalHistory as MH } from '../../api/patients'
import { theme } from '../../styles/theme'
import Card from '../../components/ui/Card'
import LoadingSpinner from '../../components/ui/LoadingSpinner'
import { childPughBadge } from '../../utils/childPugh'
import { Button } from '../../components/ui/Form'

const KIND_COLOR: Record<string, string> = {
  transplant: theme.color.primary, admission: theme.color.accent, discharge: theme.color.success,
  diagnosis: theme.color.danger, procedure: '#7B1FA2', appointment: '#0891B2', assignment: '#455A64',
  archive: theme.color.warning, note: theme.color.text2, lab: '#E65100', prescription: '#2E7D32',
  imaging: '#5E35B1', vital: '#00838F',
}

/** Patient profile › Medical History — chronological record built only from recorded data. */
export default function MedicalHistory() {
  const { id } = useParams<{ id: string }>()
  const { data, error, reload: load } = useFetch<MH>(id, () => patientsApi.medicalHistory(id!))

  if (error) return (
    <div className="dtl-page"><Card title="Medical history unavailable">
      <div style={{ fontSize: 13, color: theme.color.danger, marginBottom: 10 }}>{error}</div>
      <Button onClick={load}>Try again</Button>
    </Card></div>
  )
  if (!data) return <LoadingSpinner label="Loading medical history…" />

  const s = data.severity_at_listing
  return (
    <div className="dtl-page" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))', gap: 16, alignItems: 'start' }}>
      <Card title="Chronology" subtitle="Dated events, most recent first" style={{ gridRow: 'span 3' }}>
        {data.events.length === 0 ? (
          <div style={{ fontSize: 13, color: theme.color.muted }}>No dated events recorded.</div>
        ) : (
          <ol style={{ listStyle: 'none', borderLeft: `2px solid ${theme.color.border}`, marginLeft: 6, paddingLeft: 18 }}>
            {data.events.map((e, i) => (
              <li key={i} style={{ position: 'relative', paddingBottom: 14 }}>
                <span style={{ position: 'absolute', left: -25, top: 3, width: 12, height: 12, borderRadius: '50%',
                               background: KIND_COLOR[e.kind] ?? theme.color.text2, border: '2px solid var(--c-surface)' }} />
                <div style={{ fontSize: 11.5, color: theme.color.muted, fontFamily: 'monospace' }}>{e.date}</div>
                <div style={{ fontSize: 13.5, fontWeight: 600, color: theme.color.text }}>{e.title}</div>
                {e.detail && <div style={{ fontSize: 12.5, color: theme.color.text2, marginTop: 1 }}>{e.detail}</div>}
                <div style={{ fontSize: 10.5, color: theme.color.muted, marginTop: 2 }}>{e.source}</div>
              </li>
            ))}
          </ol>
        )}
        {data.notes.map(n => (
          <div key={n} style={{ fontSize: 12, color: theme.color.text2, background: theme.color.bg, borderRadius: theme.r.sm,
                                padding: '8px 10px', marginTop: 8 }}>{n}</div>
        ))}
      </Card>

      <Card title="Diagnoses & severity at listing">
        {data.diagnoses.map(d => (
          <Row key={d.label} k={d.label} v={d.code != null ? `Code ${d.code}` : null} />
        ))}
        <Row k="MELD score" v={s.meld_score != null ? s.meld_score.toFixed(1) : null} />
        <Row k="Child-Pugh" v={s.child_pugh_score != null ? `${s.child_pugh_score}${s.child_pugh_category ? ` (class ${childPughBadge(s.child_pugh_category).text})` : ''}` : null} />
        <Row k="BMI" v={s.bmi != null ? s.bmi.toFixed(1) : null} />
        <div style={{ fontSize: 11, color: theme.color.muted, marginTop: 8 }}>
          Diagnoses are stored as numeric codes from the source dataset.
        </div>
      </Card>

      {data.narrative.length > 0 && (
        <Card title="Recorded clinical history">
          {data.narrative.map(n => (
            <div key={n.label} style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: theme.color.muted, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{n.label}</div>
              <div style={{ fontSize: 13, color: theme.color.text, marginTop: 2, whiteSpace: 'pre-wrap' }}>{n.text}</div>
            </div>
          ))}
        </Card>
      )}

      <Card title="Follow-up records" subtitle="Listed by phase — no measurement dates are stored">
        {data.undated_followup.length === 0 ? (
          <div style={{ fontSize: 13, color: theme.color.muted }}>No follow-up records.</div>
        ) : data.undated_followup.map(p => (
          <div key={p.timepoint} style={{ padding: '8px 0', borderBottom: `1px solid ${theme.color.border}` }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: theme.color.text }}>{p.label}</span>
              <span style={{ fontSize: 11.5, color: theme.color.muted }}>{p.date ?? 'date not recorded'}</span>
            </div>
            <div style={{ fontSize: 12, color: theme.color.text2 }}>{p.recorded.length ? p.recorded.join(', ') : 'No lab values'}</div>
            {p.notes && <div style={{ fontSize: 12, color: theme.color.text2 }}>{p.notes}</div>}
          </div>
        ))}
      </Card>
    </div>
  )
}

function Row({ k, v }: { k: string; v: string | null }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '6px 0', fontSize: 12.5,
                  borderBottom: `1px solid ${theme.color.border}` }}>
      <span style={{ color: theme.color.muted }}>{k}</span>
      <span style={{ color: v ? theme.color.text : theme.color.muted, fontWeight: v ? 500 : 400 }}>{v ?? 'Not recorded'}</span>
    </div>
  )
}
