import { useParams } from 'react-router-dom'
import { useFetch } from '../../hooks/useFetch'
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts'
import { patientsApi, type ResearchProfile } from '../../api/patients'
import { theme } from '../../styles/theme'
import Card from '../../components/ui/Card'
import LoadingSpinner from '../../components/ui/LoadingSpinner'
import { Button } from '../../components/ui/Form'

const SERIES = [
  { key: 'alt', label: 'ALT', color: theme.color.alt },
  { key: 'ast', label: 'AST', color: theme.color.ast },
  { key: 'bilirubin', label: 'Bilirubin', color: theme.color.bilirubin },
  { key: 'creatinine', label: 'Creatinine', color: theme.color.creatinine },
  { key: 'inr', label: 'INR', color: '#455A64' },
  { key: 'albumin', label: 'Albumin', color: '#00838F' },
]

/**
 * Patient profile › Research — this patient's research variables, longitudinal
 * observations, outcome and dataset eligibility. Cohort-level analyses stay in
 * the global Research workspace (/research).
 */
export default function PatientResearch() {
  const { id } = useParams<{ id: string }>()
  const { data, error, reload: load } = useFetch<ResearchProfile>(id, () => patientsApi.research(id!))

  if (error) return (
    <div className="dtl-page"><Card title="Research profile unavailable">
      <div style={{ fontSize: 13, color: theme.color.danger, marginBottom: 10 }}>{error}</div>
      <Button onClick={load}>Try again</Button>
    </Card></div>
  )
  if (!data) return <LoadingSpinner label="Loading research profile…" />

  const series = data.longitudinal.series
  const plotted = SERIES.filter(s => series.some(p => p[s.key] != null))
  const c = data.completeness

  return (
    <div className="dtl-page" style={{ display: 'grid', gap: 16 }}>
      {/* Eligibility + outcome */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 16 }}>
        <Card title="Research eligibility" subtitle="Inclusion in datasets and models, with unmet criteria">
          {data.eligibility.map(e => (
            <div key={e.name} style={{ padding: '9px 0', borderBottom: `1px solid ${theme.color.border}` }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 11, fontWeight: 700, padding: '1px 8px', borderRadius: 999,
                               background: e.eligible ? 'var(--c-success-bg)' : 'var(--c-warning-bg)',
                               color: e.eligible ? theme.color.success : theme.color.warning }}>
                  {e.eligible ? '✓ Eligible' : '✕ Not eligible'}
                </span>
                <span style={{ fontSize: 13, fontWeight: 600, color: theme.color.text }}>{e.name}</span>
              </div>
              <div style={{ fontSize: 12, color: theme.color.text2, marginTop: 3 }}>{e.criteria}</div>
              {e.unmet.length > 0 && <div style={{ fontSize: 12, color: theme.color.warning }}>Unmet: {e.unmet.join('; ')}</div>}
              <div style={{ fontSize: 10.5, color: theme.color.muted, marginTop: 2 }}>Basis: {e.basis}</div>
            </div>
          ))}
        </Card>

        <Card title="Recorded outcome">
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}>
            <Stat label="Clinical status" value={data.outcome.status ?? 'Not recorded'}
              color={data.outcome.event ? theme.color.danger : data.outcome.status ? theme.color.success : theme.color.muted} />
            <Stat label="Rejection outcomes recorded" value={`${data.outcome.rejection_records}`} />
            <Stat label="Rejection episodes" value={data.outcome.rejection_records ? `${data.outcome.rejection_episodes_recorded}` : '—'} />
          </div>
          <div style={{ fontSize: 12, color: theme.color.text2, lineHeight: 1.5 }}>{data.outcome.note}</div>
          <div style={{ marginTop: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: theme.color.text2, marginBottom: 4 }}>
              <span>Research variable completeness</span><strong style={{ color: theme.color.text }}>{c.filled}/{c.total} ({c.pct}%)</strong>
            </div>
            <div style={{ height: 8, background: theme.color.border, borderRadius: 4, overflow: 'hidden' }}>
              <div style={{ width: `${c.pct}%`, height: '100%', background: c.pct >= 80 ? theme.color.success : c.pct >= 50 ? theme.color.warning : theme.color.danger }} />
            </div>
          </div>
        </Card>
      </div>

      {/* Longitudinal */}
      <Card title="Longitudinal observations"
        subtitle={`Lab values by follow-up phase${data.longitudinal.dated ? '' : ' · phases have no recorded dates, so spacing is by phase, not time'}`}>
        {plotted.length === 0 ? (
          <div style={{ fontSize: 13, color: theme.color.muted }}>No longitudinal lab values recorded.</div>
        ) : (
          <div style={{ height: 260 }}>
            <ResponsiveContainer>
              <LineChart data={series} margin={{ left: -10, right: 16, top: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--c-chart-grid)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--c-text-muted)' }} />
                <YAxis tick={{ fontSize: 11, fill: 'var(--c-text-muted)' }} />
                <Tooltip contentStyle={{ background: 'var(--c-surface)', border: '1px solid var(--c-border)', borderRadius: 8, fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {plotted.map(s => (
                  <Line key={s.key} dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} connectNulls={false}
                    dot={{ r: 3 }} isAnimationActive={false} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
        <div style={{ fontSize: 11.5, color: theme.color.muted, marginTop: 6 }}>
          Measured: {data.longitudinal.measured.join(', ') || 'none'}. Units are as stored in the source dataset.
        </div>
      </Card>

      {/* Variables */}
      <Card title="Research variables"
        subtitle={`Percentile = position among ${data.comparison_cohort.size} ${data.comparison_cohort.label} patients with a recorded value`}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 16 }}>
          {data.variables.map(g => (
            <div key={g.title}>
              <div style={{ fontSize: 10.5, fontWeight: 700, color: theme.color.muted, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>{g.title}</div>
              {g.variables.map(v => (
                <div key={v.key} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '5px 0',
                                          borderBottom: `1px solid ${theme.color.border}`, fontSize: 12.5 }}>
                  <span style={{ color: theme.color.text2 }}>{v.label}</span>
                  <span style={{ textAlign: 'right' }}>
                    {v.value == null ? <span style={{ color: theme.color.muted }}>Not recorded</span> : (
                      <span style={{ color: theme.color.text, fontWeight: 500 }}>
                        {typeof v.value === 'number' ? +v.value.toFixed(2) : v.value}{v.unit ? ` ${v.unit}` : ''}
                      </span>
                    )}
                    {v.program_percentile != null && (
                      <span style={{ marginLeft: 6, fontSize: 11, color: theme.color.muted }}>P{v.program_percentile.toFixed(0)}</span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </Card>

      <div style={{ fontSize: 12, color: theme.color.muted }}>
        Cohort-level analyses (survival, distributions, model performance) are in the Research workspace under Hospital Analytics.
      </div>
    </div>
  )
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div style={{ flex: '1 1 120px', border: `1px solid ${theme.color.border}`, borderRadius: theme.r.md, padding: '8px 12px' }}>
      <div style={{ fontSize: 11, color: theme.color.muted }}>{label}</div>
      <div style={{ fontSize: 16, fontWeight: 700, color: color ?? theme.color.text }}>{value}</div>
    </div>
  )
}
