import { useState } from 'react'
import { theme } from '../../styles/theme'
import type { RiskAssessment, RiskFactorDetail } from '../../api/predictions'

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div style={{ fontSize: 10.5, fontWeight: 700, color: theme.color.muted, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{label}</div>
      <div style={{ fontSize: 12.5, color: theme.color.text, marginTop: 3, lineHeight: 1.5 }}>{children}</div>
    </div>
  )
}

/** Where the patient's value falls on the reference scale (only when a scale exists). */
function RangeBar({ f }: { f: RiskFactorDetail }) {
  const lo = f.reference_low ?? 0
  const hi = f.reference_high
  if (hi == null) return null
  const span = hi - lo
  const pos = Math.max(0, Math.min(1, (f.value - lo) / span))
  const out = f.value < lo || f.value > hi
  return (
    <div style={{ marginTop: 6 }}>
      <div style={{ position: 'relative', height: 6, borderRadius: 3, background: `linear-gradient(90deg, ${theme.color.success}55, ${theme.color.warning}55, ${theme.color.danger}55)` }}>
        <span style={{ position: 'absolute', left: `calc(${pos * 100}% - 6px)`, top: -4, width: 12, height: 14, borderRadius: 3,
                       background: out ? theme.color.danger : theme.color.text, border: '2px solid var(--c-surface)' }} />
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: theme.color.muted, marginTop: 3 }}>
        <span>{lo}{f.unit ? ` ${f.unit}` : ''}</span>
        {out && <span style={{ color: theme.color.danger, fontWeight: 600 }}>outside reference scale</span>}
        <span>{hi}{f.unit ? ` ${f.unit}` : ''}</span>
      </div>
    </div>
  )
}

function FactorRow({ f, open, onToggle }: { f: RiskFactorDetail; open: boolean; onToggle: () => void }) {
  const up = f.direction === 'increases_risk'
  const color = up ? theme.color.rejection : theme.color.success
  const flagged = f.warnings.length > 0 || !!f.caveat || f.outside_training_distribution
  return (
    <div style={{ border: `1px solid ${theme.color.border}`, borderRadius: theme.r.md, marginBottom: 8, overflow: 'hidden' }}>
      <button onClick={onToggle} aria-expanded={open} style={{ width: '100%', textAlign: 'left', padding: '12px 14px', display: 'block' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13.5, fontWeight: 700, color: theme.color.text }}>{f.label}</span>
          <span style={{ fontSize: 13, color: theme.color.text2 }}>
            {f.value}{f.unit ? ` ${f.unit}` : ''}
          </span>
          <span style={{ fontSize: 11, fontWeight: 700, padding: '1px 8px', borderRadius: 999, color, background: up ? 'var(--c-danger-bg)' : 'var(--c-success-bg)' }}>
            {up ? '↑ raises score' : '↓ lowers score'}
          </span>
          {flagged && <span title="See details" style={{ fontSize: 11, fontWeight: 700, color: theme.color.warning }}>⚠ review</span>}
          <span style={{ marginLeft: 'auto', fontSize: 13, fontWeight: 700, color }}>{f.contribution_pct}%</span>
          <span style={{ color: theme.color.muted, fontSize: 12 }}>{open ? '▾' : '▸'}</span>
        </div>
        <div style={{ height: 6, background: theme.color.border, borderRadius: 3, overflow: 'hidden', marginTop: 8 }}>
          <div style={{ height: '100%', width: `${f.contribution_pct}%`, background: color, borderRadius: 3 }} />
        </div>
      </button>
      {open && (
        <div style={{ padding: '4px 14px 14px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14,
                      borderTop: `1px solid ${theme.color.border}`, paddingTop: 12, background: theme.color.bg }}>
          <Detail label="What it measures">{f.explanation}</Detail>
          <Detail label="Clinical reference">
            {f.reference ?? 'No standard reference range.'}
            <RangeBar f={f} />
          </Detail>
          <Detail label="This patient vs cohort">
            {f.cohort_percentile != null ? `${f.cohort_percentile.toFixed(0)}th percentile of recorded values. ` : ''}
            Training data: mean {f.training_mean}, SD {f.training_sd} → z = {f.z_score}
            {f.outside_training_distribution && (
              <div style={{ color: theme.color.warning, fontWeight: 600, marginTop: 4 }}>
                More than 3 SD from the training mean — the model is extrapolating.
              </div>
            )}
          </Detail>
          <Detail label="Model attribution">
            Coefficient {f.coefficient} × standardised value {f.z_score} = {f.log_odds_contribution > 0 ? '+' : ''}
            {f.log_odds_contribution} log-odds ({f.contribution_pct}% of total attribution).
          </Detail>
          {(f.caveat || f.warnings.length > 0) && (
            <div style={{ gridColumn: '1 / -1', display: 'grid', gap: 6 }}>
              {f.caveat && <Note tone="warning">{f.caveat}</Note>}
              {f.warnings.map(w => <Note key={w} tone="danger">{w}</Note>)}
            </div>
          )}
          {f.source && <div style={{ gridColumn: '1 / -1', fontSize: 11, color: theme.color.muted }}>Source: {f.source}</div>}
        </div>
      )}
    </div>
  )
}

export function Note({ tone, children }: { tone: 'warning' | 'danger' | 'info'; children: React.ReactNode }) {
  const c = tone === 'danger' ? theme.color.danger : tone === 'warning' ? theme.color.warning : theme.color.primary
  const bg = tone === 'danger' ? 'var(--c-danger-bg)' : tone === 'warning' ? 'var(--c-warning-bg)' : 'var(--c-primary-bg)'
  return (
    <div style={{ fontSize: 12, lineHeight: 1.5, color: theme.color.text, background: bg, borderLeft: `3px solid ${c}`,
                  padding: '8px 10px', borderRadius: 4 }}>{children}</div>
  )
}

export default function FactorExplainer({ risk }: { risk: RiskAssessment }) {
  const [open, setOpen] = useState<string | null>(risk.factors?.[0]?.key ?? null)
  if (risk.status !== 'available' || !risk.factors) {
    return <div style={{ fontSize: 13, color: theme.color.text2 }}>{risk.reason}</div>
  }
  return (
    <div>
      <Note tone="info">
        <strong>Attribution is not causation.</strong> Percentages show how much each input moved <em>this model's</em> score
        for this patient (exact for a linear model: coefficient × standardised value). They describe statistical association
        in a small training cohort, not the clinical effect of changing that factor.
      </Note>
      <div style={{ height: 12 }} />
      {risk.factors.map(f => (
        <FactorRow key={f.key} f={f} open={open === f.key} onToggle={() => setOpen(o => o === f.key ? null : f.key)} />
      ))}
      <div style={{ fontSize: 11.5, color: theme.color.muted, marginTop: 4 }}>
        Baseline (intercept): {risk.intercept} log-odds — the score of a patient with average values for every input.
      </div>
    </div>
  )
}
