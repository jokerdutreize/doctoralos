import type { ReactNode } from 'react'
import {
  ResponsiveContainer, ComposedChart, Area, Line, LineChart, BarChart, Bar, ScatterChart, Scatter,
  XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine,
} from 'recharts'
import { theme } from '../styles/theme'
import Card from '../components/ui/Card'
import LoadingSpinner from '../components/ui/LoadingSpinner'
import { Button } from '../components/ui/Form'
import { useFetch } from '../hooks/useFetch'
import ModelLimitations from '../components/risk/ModelLimitations'
import {
  getResearchWorkspace, type Bucket, type ResearchWorkspace, type SurvivalAvailable, type ShapFeature,
  type Unavailable,
} from '../api/research'

/*
 * Hospital-wide Research Workspace — cohort statistics, survival analysis,
 * model explainability and evaluation. Every number comes from
 * /api/analytics/research/; when an analysis cannot be supported by the
 * recorded data the page says so. There are no fallback values.
 */

const AXIS = { fontSize: 11, fill: 'var(--c-text-muted)' }
const TIP = { background: 'var(--c-surface)', border: '1px solid var(--c-border)', borderRadius: 8, fontSize: 12 }
const SERIES = theme.color.primary

export default function Research() {
  const { data, error, loading, reload } = useFetch<ResearchWorkspace>('research', getResearchWorkspace)

  return (
    <div className="dtl-page" style={{ display: 'grid', gap: 16 }}>
      <div>
        <h1 style={{ fontSize: 22, fontWeight: 700, color: theme.color.text, margin: 0 }}>Research Workspace</h1>
        <div style={{ fontSize: 13, color: theme.color.text2, marginTop: 4 }}>
          Cohort-level analyses computed from recorded data. Patient-level research is in each patient profile.
          {data && <> · Cohort: <strong style={{ color: theme.color.text }}>{data.scope}</strong> ({data.cohort.n})</>}
        </div>
      </div>

      {loading ? <LoadingSpinner label="Computing cohort analyses…" />
        : error || !data ? (
          <Card title="Research data unavailable">
            <div style={{ fontSize: 13, color: theme.color.danger, marginBottom: 6 }}>{error}</div>
            <div style={{ fontSize: 12.5, color: theme.color.text2, marginBottom: 12 }}>
              No figures are shown because none could be loaded. Nothing on this page is estimated or filled in.
            </div>
            <Button onClick={reload}>Try again</Button>
          </Card>
        ) : data.cohort.n === 0 ? (
          <Card title="No patients in this cohort">
            <div style={{ fontSize: 13, color: theme.color.text2 }}>There are no active patients you are authorised to access.</div>
          </Card>
        ) : <Workspace d={data} />}
    </div>
  )
}

function Workspace({ d }: { d: ResearchWorkspace }) {
  const c = d.cohort
  const vital = Object.fromEntries(c.outcomes.vital_status.map(b => [b.label, b.count]))
  const s = d.survival
  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 170px), 1fr))', gap: 12 }}>
        <Kpi label="Patients in cohort" value={c.n} />
        <Kpi label="Deaths recorded" value={vital['Died'] ?? 0} />
        <Kpi label="Vital status not recorded" value={vital['Not recorded'] ?? 0} tone={vital['Not recorded'] ? 'warn' : undefined} />
        <Kpi label="Evaluable for survival" value={s.n_evaluable} tone={s.n_evaluable ? undefined : 'warn'}
          hint={s.n_evaluable ? undefined : 'needs dated outcomes'} />
      </div>

      {/* ── A. Cohort statistics ─────────────────────────────────────────── */}
      <Section title="Cohort statistics">
        <div style={grid(300)}>
          <Card title="Transplant program"><Bars rows={c.distributions.program} /></Card>
          <Card title="Sex"><Bars rows={c.distributions.sex} /></Card>
          <Card title="Age at listing"><Bars rows={c.distributions.age} /></Card>
          <Card title="MELD score"><Bars rows={c.distributions.meld} /></Card>
          <Card title="Child-Pugh class"><Bars rows={c.distributions.child_pugh} /></Card>
          <Card title="Graft type"><Bars rows={c.distributions.graft_type} /></Card>
        </div>
        <Card title="Transplants by operation year" subtitle="Patients per year of surgery">
          <YearChart rows={c.distributions.operation_year} />
        </Card>
      </Section>

      <Section title="Outcomes, completeness and follow-up">
        <div style={grid(320)}>
          <Card title="Outcome distribution" subtitle={c.outcomes.note}>
            <SubLabel>Vital status</SubLabel>
            <Bars rows={c.outcomes.vital_status} />
            <SubLabel>Graft rejection</SubLabel>
            <Bars rows={c.outcomes.rejection} />
          </Card>
          <Card title="Data completeness" subtitle="Share of cohort with a recorded value">
            {c.completeness.map(r => <Meter key={r.key} label={r.label} pct={r.pct} detail={`${r.filled}/${r.total}`} />)}
          </Card>
          <Card title="Follow-up availability" subtitle={c.follow_up.note}>
            {c.follow_up.phases.map(p => (
              <Row key={p.key} k={p.label} v={`${p.patients} patients · ${p.dated} dated`} />
            ))}
            <Row k="Operation date recorded" v={`${c.follow_up.with_operation_date}`} />
            <Row k="Date of death recorded" v={`${c.follow_up.with_date_of_death}`} />
            <Row k="Last follow-up date recorded" v={`${c.follow_up.with_last_followup}`} />
          </Card>
        </div>
      </Section>

      {/* ── B. Survival ──────────────────────────────────────────────────── */}
      <Section title="Survival analysis">
        <Card title="Kaplan–Meier overall survival"
          subtitle={`Outcome: ${s.outcome}. Time origin: ${s.time_origin}. ${s.censoring}`}>
          {s.status === 'available' ? <SurvivalView s={s} /> : (
            <Insufficient u={s} extra={
              s.excluded.length > 0 && (
                <div style={{ marginTop: 10 }}>
                  <SubLabel>Why patients could not be included</SubLabel>
                  {s.excluded.map(e => <Row key={e.reason} k={e.reason} v={`${e.count}`} />)}
                </div>
              )} />
          )}
        </Card>
      </Section>

      {/* ── C. Explainability ────────────────────────────────────────────── */}
      <Section title="Model explainability">
        {d.explainability.status === 'available' ? (() => {
          const x = d.explainability
          return (
            <Card title="SHAP feature attribution — mortality model"
              subtitle={`Model version ${x.model_version ?? '—'} · ${x.n_explained} patients explained` +
                (x.n_excluded_missing_inputs ? ` · ${x.n_excluded_missing_inputs} excluded (missing inputs)` : '')}>
              <SubLabel>Mean |SHAP| (log-odds) — overall importance</SubLabel>
              <div style={{ height: 40 + x.features.length * 36 }}>
                <ResponsiveContainer>
                  <BarChart data={x.features} layout="vertical" margin={{ left: 10, right: 24 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--c-chart-grid)" horizontal={false} />
                    <XAxis type="number" tick={AXIS} />
                    <YAxis type="category" dataKey="label" tick={AXIS} width={130} />
                    <Tooltip contentStyle={TIP} formatter={(v) => [Number(v).toFixed(3), 'Mean |SHAP|']} />
                    <Bar dataKey="mean_abs_shap" fill={SERIES} radius={[0, 4, 4, 0]} barSize={18} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div style={{ ...grid(280), marginTop: 12 }}>
                {x.features.map(f => <ShapScatter key={f.key} f={f} />)}
              </div>
              <Note>{x.method}</Note>
              <Note>{x.only_model_features} {x.caveat}</Note>
            </Card>
          )
        })() : <Card title="SHAP feature attribution"><Insufficient u={d.explainability} /></Card>}
      </Section>

      {/* ── D. Evaluation ───────────────────────────────────────────────── */}
      <Section title="Model evaluation">
        <Card title="ROC curve — mortality model"
          subtitle={'model_version' in d.evaluation && d.evaluation.model_version ? `Model version ${d.evaluation.model_version}` : undefined}>
          {d.evaluation.status === 'available' ? (() => {
            const e = d.evaluation
            return (<>
              <ModelLimitations intendedUse={e.intended_use} limitations={e.limitations} />
              <div style={grid(300)}>
                <div style={{ height: 300 }}>
                  <ResponsiveContainer>
                    <LineChart data={e.roc} margin={{ left: 0, right: 16, top: 8, bottom: 14 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--c-chart-grid)" />
                      <XAxis type="number" dataKey="fpr" domain={[0, 1]} tick={AXIS}
                        label={{ value: '1 − specificity', position: 'insideBottom', offset: -8, fontSize: 11, fill: 'var(--c-text-muted)' }} />
                      <YAxis type="number" domain={[0, 1]} tick={AXIS}
                        label={{ value: 'Sensitivity', angle: -90, position: 'insideLeft', offset: 14, fontSize: 11, fill: 'var(--c-text-muted)' }} />
                      <ReferenceLine segment={[{ x: 0, y: 0 }, { x: 1, y: 1 }]} stroke={theme.color.baseline} strokeDasharray="4 4" />
                      <Tooltip contentStyle={TIP} labelFormatter={(v) => `FPR ${Number(v).toFixed(3)}`}
                        formatter={(v) => [Number(v).toFixed(3), 'Sensitivity']} />
                      <Line type="linear" dataKey="tpr" stroke={SERIES} strokeWidth={2} dot={false} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
                <div>
                  <div style={{ fontSize: 30, fontWeight: 700, color: theme.color.text, lineHeight: 1.1 }}>{e.auroc.toFixed(3)}</div>
                  <div style={{ fontSize: 12.5, color: theme.color.text2, marginBottom: 10 }}>
                    AUROC · 95% CI {e.auroc_ci[0].toFixed(3)}–{e.auroc_ci[1].toFixed(3)}
                  </div>
                  {e.warning && <Warn>{e.warning}</Warn>}
                  <Row k="Patients evaluated" v={`${e.n}`} />
                  <Row k="Deaths (events)" v={`${e.n_events} (${(100 * e.n_events / e.n).toFixed(1)}%)`} />
                  <Row k="Non-events" v={`${e.n_non_events}`} />
                  <Row k="Excluded (missing inputs)" v={`${e.excluded_missing_features}`} />
                  <Row k="Predictors" v={e.features.join(', ')} />
                  <Note>{e.method}</Note>
                  <Note>Outcome: {e.outcome}. Cohort: {e.cohort}.</Note>
                  <Note>{e.ci_method}{e.delong_ci && <> (DeLong 95% CI {e.delong_ci[0].toFixed(2)}–{e.delong_ci[1].toFixed(2)})</>}. {e.calibration}</Note>
                </div>
              </div>
            </>)
          })() : <Insufficient u={d.evaluation} />}
        </Card>
      </Section>

      <Section title="Data needed for further analyses">
        <Card>
          {d.data_requirements.map(r => (
            <div key={r.analysis} style={{ padding: '8px 0', borderBottom: `1px solid ${theme.color.border}` }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: theme.color.text }}>{r.analysis}</div>
              <div style={{ fontSize: 12.5, color: theme.color.text2 }}>{r.needs}</div>
            </div>
          ))}
        </Card>
      </Section>
    </>
  )
}

// ── Survival ──────────────────────────────────────────────────────────────────

function SurvivalView({ s }: { s: SurvivalAvailable }) {
  const data = s.curve.map(p => ({ ...p, ci: [p.ci_low, p.ci_high] as [number, number] }))
  return (
    <div>
      {s.warning && <Warn>{s.warning}</Warn>}
      <div style={{ height: 300 }}>
        <ResponsiveContainer>
          <ComposedChart data={data} margin={{ left: 0, right: 16, top: 8, bottom: 14 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--c-chart-grid)" />
            <XAxis type="number" dataKey="month" tick={AXIS} domain={[0, 'dataMax']}
              label={{ value: 'Months since transplant', position: 'insideBottom', offset: -8, fontSize: 11, fill: 'var(--c-text-muted)' }} />
            <YAxis domain={[0, 1]} tick={AXIS} tickFormatter={v => `${Math.round(v * 100)}%`} />
            <Tooltip contentStyle={TIP} labelFormatter={v => `Month ${v}`}
              formatter={(v, name) => Array.isArray(v)
                ? [`${(v[0] * 100).toFixed(1)}–${(v[1] * 100).toFixed(1)}%`, '95% CI']
                : [`${(Number(v) * 100).toFixed(1)}%`, name === 'survival' ? 'Survival' : String(name)]} />
            <Area type="stepAfter" dataKey="ci" stroke="none" fill={SERIES} fillOpacity={0.12} isAnimationActive={false} />
            <Line type="stepAfter" dataKey="survival" stroke={SERIES} strokeWidth={2} dot={false} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div style={{ overflowX: 'auto', marginTop: 8 }}>
        <table style={{ borderCollapse: 'collapse', fontSize: 12, minWidth: 420, width: '100%' }}>
          <thead><tr>{['Month', 'Survival', '95% CI', 'At risk'].map(h => (
            <th key={h} style={{ textAlign: 'left', padding: '6px 8px', color: theme.color.muted, borderBottom: `1px solid ${theme.color.border}` }}>{h}</th>))}</tr></thead>
          <tbody>{s.table.map(r => (
            <tr key={r.month}>
              <td style={td}>{r.month}</td><td style={td}>{(r.survival * 100).toFixed(1)}%</td>
              <td style={td}>{(r.ci_low * 100).toFixed(1)}–{(r.ci_high * 100).toFixed(1)}%</td><td style={td}>{r.at_risk}</td>
            </tr>))}</tbody>
        </table>
      </div>
      <Note>
        {s.n_evaluable} patients, {s.n_events} deaths. Median follow-up {s.median_followup_months} months (max {s.max_followup_months}).
        Operations {s.observation_period.first_operation} to {s.observation_period.last_operation}. {s.ci_method}.
      </Note>
    </div>
  )
}

// ── Pieces ────────────────────────────────────────────────────────────────────

function ShapScatter({ f }: { f: ShapFeature }) {
  return (
    <div>
      <SubLabel>{f.label}{f.unit ? ` (${f.unit})` : ''} — {f.direction}</SubLabel>
      <div style={{ height: 200 }}>
        <ResponsiveContainer>
          <ScatterChart margin={{ left: 0, right: 12, top: 6, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--c-chart-grid)" />
            <XAxis type="number" dataKey="value" name={f.label} tick={AXIS} domain={['dataMin', 'dataMax']} />
            <YAxis type="number" dataKey="shap" name="SHAP" tick={AXIS} width={40} />
            <ReferenceLine y={0} stroke={theme.color.baseline} />
            <Tooltip contentStyle={TIP} formatter={(v, n) => [Number(v).toFixed(3), String(n)]} />
            <Scatter data={f.points} fill={SERIES} fillOpacity={0.45} isAnimationActive={false} />
          </ScatterChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

function YearChart({ rows }: { rows: Bucket[] }) {
  const dated = rows.filter(r => r.label !== 'Not recorded').sort((a, b) => a.label.localeCompare(b.label))
  const missing = rows.find(r => r.label === 'Not recorded')
  return (
    <>
      <div style={{ height: 220 }}>
        <ResponsiveContainer>
          <BarChart data={dated} margin={{ left: -10, right: 8, top: 8 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--c-chart-grid)" vertical={false} />
            <XAxis dataKey="label" tick={AXIS} />
            <YAxis tick={AXIS} allowDecimals={false} />
            <Tooltip contentStyle={TIP} formatter={(v) => [v, 'Patients']} cursor={{ fill: 'var(--c-chart-grid)' }} />
            <Bar dataKey="count" fill={SERIES} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      {missing && <Note>{missing.count} patients have no operation date and are not shown.</Note>}
    </>
  )
}

function Bars({ rows }: { rows: Bucket[] }) {
  const max = Math.max(1, ...rows.map(r => r.count))
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      {rows.map(r => {
        const missing = r.label === 'Not recorded'
        return (
          <div key={r.label} title={`${r.label}: ${r.count} (${r.pct}%)`}
            style={{ display: 'grid', gridTemplateColumns: 'minmax(90px, 40%) 1fr auto', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
            <span style={{ color: missing ? theme.color.muted : theme.color.text2, fontStyle: missing ? 'italic' : 'normal',
                           overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</span>
            <div style={{ height: 8, background: theme.color.bg, borderRadius: 4 }}>
              <div style={{ width: `${(100 * r.count) / max}%`, height: '100%', borderRadius: 4,
                            background: missing ? theme.color.baseline : SERIES }} />
            </div>
            <span style={{ color: theme.color.text, fontVariantNumeric: 'tabular-nums', minWidth: 74, textAlign: 'right' }}>
              {r.count} <span style={{ color: theme.color.muted }}>({r.pct}%)</span>
            </span>
          </div>
        )
      })}
    </div>
  )
}

function Meter({ label, pct, detail }: { label: string; pct: number; detail: string }) {
  const color = pct >= 80 ? theme.color.success : pct >= 50 ? theme.color.warning : theme.color.danger
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(110px, 45%) 1fr auto', alignItems: 'center', gap: 8, fontSize: 12, padding: '3px 0' }}>
      <span style={{ color: theme.color.text2 }}>{label}</span>
      <div style={{ height: 6, background: theme.color.bg, borderRadius: 3 }}>
        <div style={{ width: `${pct}%`, height: '100%', background: color, borderRadius: 3 }} />
      </div>
      <span style={{ color: theme.color.text, fontVariantNumeric: 'tabular-nums', minWidth: 80, textAlign: 'right' }}>
        {pct}% <span style={{ color: theme.color.muted }}>{detail}</span>
      </span>
    </div>
  )
}

function Insufficient({ u, extra }: { u: Unavailable; extra?: ReactNode }) {
  return (
    <div>
      <div style={{ display: 'inline-block', fontSize: 11.5, fontWeight: 700, padding: '2px 10px', borderRadius: 999,
                    background: 'var(--c-warning-bg)', color: theme.color.warning, marginBottom: 8 }}>
        ⚠ {u.status === 'insufficient_data' ? 'Insufficient data' : 'Not available'}
      </div>
      <div style={{ fontSize: 13, color: theme.color.text2, lineHeight: 1.55 }}>{u.reason}</div>
      {u.requires && u.requires.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <SubLabel>Data required</SubLabel>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: theme.color.text2, lineHeight: 1.6 }}>
            {u.requires.map(r => <li key={r}>{r}</li>)}
          </ul>
        </div>
      )}
      {extra}
    </div>
  )
}

function Kpi({ label, value, hint, tone }: { label: string; value: number; hint?: string; tone?: 'warn' }) {
  return (
    <div style={{ background: theme.color.surface, border: `1px solid ${theme.color.border}`, borderRadius: theme.r.lg,
                  padding: '14px 16px', boxShadow: theme.shadow.sm }}>
      <div style={{ fontSize: 12, color: theme.color.muted }}>{label}</div>
      <div style={{ fontSize: 24, fontWeight: 700, color: tone === 'warn' ? theme.color.warning : theme.color.text }}>{value}</div>
      {hint && <div style={{ fontSize: 11, color: theme.color.muted }}>{hint}</div>}
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section style={{ display: 'grid', gap: 12 }}>
      <h2 style={{ fontSize: 12, fontWeight: 700, color: theme.color.muted, textTransform: 'uppercase', letterSpacing: '0.07em', margin: '8px 0 0' }}>{title}</h2>
      {children}
    </section>
  )
}

const td = { padding: '6px 8px', borderBottom: `1px solid ${theme.color.border}`, color: theme.color.text, fontVariantNumeric: 'tabular-nums' as const }
const grid = (min: number) => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${min}px), 1fr))`, gap: 12, alignItems: 'start' })
const SubLabel = ({ children }: { children: ReactNode }) => (
  <div style={{ fontSize: 10.5, fontWeight: 700, color: theme.color.muted, textTransform: 'uppercase', letterSpacing: '0.06em', margin: '6px 0' }}>{children}</div>
)
const Row = ({ k, v }: { k: string; v: string }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '5px 0', fontSize: 12.5, borderBottom: `1px solid ${theme.color.border}` }}>
    <span style={{ color: theme.color.text2 }}>{k}</span><span style={{ color: theme.color.text, textAlign: 'right' }}>{v}</span>
  </div>
)
const Note = ({ children }: { children: ReactNode }) => (
  <div style={{ fontSize: 11.5, color: theme.color.muted, marginTop: 8, lineHeight: 1.5 }}>{children}</div>
)
const Warn = ({ children }: { children: ReactNode }) => (
  <div style={{ fontSize: 12, color: theme.color.warning, background: 'var(--c-warning-bg)', borderRadius: theme.r.sm, padding: '6px 10px', marginBottom: 8 }}>⚠ {children}</div>
)
