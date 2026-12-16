import { useState } from 'react'
import { PieChart, Pie, Cell } from 'recharts'
import { theme } from '../../styles/theme'
import { levelColor, levelBg } from '../../utils/format'
import { fmtDateTime } from '../ui/Form'
import type { RiskAssessment } from '../../api/predictions'

const STATUS_STYLE: Record<string, { bg: string; fg: string; icon: string }> = {
  missing_input:              { bg: 'var(--c-warning-bg)', fg: theme.color.warning, icon: '⚠' },
  model_unavailable:          { bg: 'var(--c-danger-bg)',  fg: theme.color.danger,  icon: '⨯' },
  insufficient_training_data: { bg: '#ECEFF1',             fg: '#455A64',           icon: '∅' },
  no_outcome_data:            { bg: '#ECEFF1',             fg: '#455A64',           icon: '∅' },
  data_under_verification:    { bg: 'var(--c-danger-bg)',  fg: theme.color.danger,  icon: '⚠' },
}

function Gauge({ value, color, size = 150 }: { value: number; color: string; size?: number }) {
  return (
    <div style={{ position: 'relative', width: size, height: size / 2 + 10 }}>
      <PieChart width={size} height={size / 2 + 10}>
        <Pie data={[{ v: value }, { v: 1 - value }]} cx={size / 2} cy={size / 2} startAngle={180} endAngle={0}
          innerRadius={size * 0.33} outerRadius={size * 0.46} dataKey="v" strokeWidth={0} isAnimationActive={false}>
          <Cell fill={color} /><Cell fill={theme.color.border} />
        </Pie>
      </PieChart>
      <div style={{ position: 'absolute', bottom: 0, left: '50%', transform: 'translateX(-50%)', textAlign: 'center' }}>
        <div style={{ fontSize: 24, fontWeight: 800, color, lineHeight: 1 }}>{Math.round(value * 100)}<span style={{ fontSize: 12, fontWeight: 600 }}>/100</span></div>
      </div>
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '6px 0',
                  borderTop: `1px solid ${theme.color.border}`, fontSize: 12 }}>
      <span style={{ color: theme.color.muted }}>{label}</span>
      <span style={{ color: theme.color.text, fontWeight: 500, textAlign: 'right' }}>{children}</span>
    </div>
  )
}

function TrendChip({ r }: { r: RiskAssessment }) {
  const t = r.trend
  if (!t?.direction) return <span style={{ color: theme.color.muted }}>No previous prediction</span>
  const up = t.direction === 'increasing', down = t.direction === 'decreasing'
  const color = up ? theme.color.danger : down ? theme.color.success : theme.color.text2
  return (
    <span style={{ color, fontWeight: 600 }}>
      {up ? '▲' : down ? '▼' : '▬'} {t.direction} ({t.change! > 0 ? '+' : ''}{(t.change! * 100).toFixed(1)} pts)
    </span>
  )
}

function MortalityCard({ r }: { r: RiskAssessment }) {
  const [showUnc, setShowUnc] = useState(false)
  const band = r.risk_band!
  const color = levelColor(band)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch' }}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, paddingBottom: 10 }}>
        <Gauge value={r.probability!} color={color} />
        <span style={{ fontSize: 11, padding: '2px 10px', borderRadius: 999, background: levelBg(band), color, fontWeight: 700 }}>
          {band.toUpperCase()} BAND
        </span>
        <span style={{ fontSize: 11, color: theme.color.muted, textAlign: 'center' }}>
          Relative score (0–100) · not a probability of death
        </span>
      </div>
      <Row label="Cohort position">
        {r.cohort_percentile != null ? `Higher than ${r.cohort_percentile.toFixed(0)}% of patients` : '—'}
      </Row>
      <Row label="Last prediction">{fmtDateTime(r.last_prediction_at)}</Row>
      <Row label="Previous score">
        {r.trend?.previous != null
          ? <>{(r.trend.previous * 100).toFixed(0)}/100 <span style={{ color: theme.color.muted }}>({fmtDateTime(r.trend.previous_at)})</span></>
          : <span style={{ color: theme.color.muted }}>None recorded</span>}
      </Row>
      <Row label="Change"><TrendChip r={r} /></Row>
      <Row label="Confidence / uncertainty">
        <button onClick={() => setShowUnc(s => !s)} style={{ color: theme.color.primary, fontSize: 12, fontWeight: 600 }}>
          Not available {showUnc ? '▾' : '▸'}
        </button>
      </Row>
      {showUnc && (
        <div style={{ fontSize: 11.5, color: theme.color.text2, background: theme.color.bg, borderRadius: theme.r.sm,
                      padding: '8px 10px', lineHeight: 1.5 }}>{r.uncertainty?.reason}</div>
      )}
    </div>
  )
}

function UnavailableCard({ r }: { r: RiskAssessment }) {
  const s = STATUS_STYLE[r.status] ?? STATUS_STYLE.no_outcome_data
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ height: 85, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <span style={{ fontSize: 28, fontWeight: 800, color: theme.color.border }}>N/A</span>
      </div>
      <span style={{ alignSelf: 'center', fontSize: 11, padding: '2px 10px', borderRadius: 999, background: s.bg, color: s.fg, fontWeight: 700 }}>
        {s.icon} {r.status_label}
      </span>
      <div style={{ fontSize: 12, color: theme.color.text2, lineHeight: 1.55 }}>{r.reason}</div>
      {r.missing_inputs && r.missing_inputs.length > 0 && (
        <div style={{ fontSize: 12 }}>
          <span style={{ color: theme.color.muted }}>Missing: </span>
          {r.missing_inputs.map(m => (
            <span key={m.field} style={{ marginRight: 6, padding: '1px 7px', borderRadius: 999, background: 'var(--c-warning-bg)',
                                         color: theme.color.warning, fontWeight: 600 }}>{m.label}</span>
          ))}
        </div>
      )}
      {r.flagged_inputs && r.flagged_inputs.length > 0 && (
        <div style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {r.flagged_inputs.map(f => (
            <div key={f.field + f.code}>
              <span style={{ color: theme.color.muted }}>{f.field}: </span>
              recorded <strong>{f.recorded_value || '—'}</strong>
              {f.source_value && <> · source file <strong>{f.source_value}</strong></>}
            </div>
          ))}
        </div>
      )}
      {r.data_needed && (
        <div style={{ fontSize: 11.5, color: theme.color.muted, borderTop: `1px solid ${theme.color.border}`, paddingTop: 8 }}>
          <strong style={{ color: theme.color.text2 }}>Data needed: </strong>{r.data_needed}
        </div>
      )}
    </div>
  )
}

export default function RiskCards({ risks }: { risks: RiskAssessment[] }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 14 }}>
      {risks.map(r => (
        <div key={r.risk_type} style={{
          background: theme.color.surface, border: `1px solid ${theme.color.border}`, borderRadius: theme.r.lg,
          boxShadow: theme.shadow.sm, padding: '16px 18px',
          borderTop: `3px solid ${r.status === 'available' ? levelColor(r.risk_band!) : theme.color.border}`,
        }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: theme.color.text, marginBottom: 10 }}>{r.label}</div>
          {r.status === 'available' ? <MortalityCard r={r} /> : <UnavailableCard r={r} />}
        </div>
      ))}
    </div>
  )
}
