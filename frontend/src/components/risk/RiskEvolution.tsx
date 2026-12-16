import { useMemo, useState } from 'react'
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceArea, ReferenceLine,
} from 'recharts'
import { theme } from '../../styles/theme'
import { levelColor } from '../../utils/format'
import { TD, TH, fmtDateTime } from '../ui/Form'
import type { PredictionHistoryPoint } from '../../api/predictions'

const PERIODS = [
  { id: '30', label: '30 days', days: 30 },
  { id: '90', label: '90 days', days: 90 },
  { id: '365', label: '1 year', days: 365 },
  { id: 'all', label: 'All', days: Infinity },
] as const

const FEATURE_LABELS: Record<string, string> = { meld_score: 'MELD', cold_ischemia_time: 'Cold ischemia', age: 'Age' }

interface Props {
  history:    PredictionHistoryPoint[]
  bands:      { moderate: number; high: number }
  significant: number
}

function Dot(props: { cx?: number; cy?: number; payload?: PredictionHistoryPoint & { t: number } }) {
  const { cx, cy, payload } = props
  if (cx == null || cy == null || !payload) return null
  const sig = payload.significant
  return (
    <g>
      {sig && <circle cx={cx} cy={cy} r={9} fill="none" stroke={theme.color.danger} strokeWidth={1.5} strokeDasharray="2 2" />}
      <circle cx={cx} cy={cy} r={4.5} fill={levelColor(payload.risk_band)} stroke="#fff" strokeWidth={1.5} />
    </g>
  )
}

function TooltipBody({ active, payload }: { active?: boolean; payload?: { payload: PredictionHistoryPoint }[] }) {
  if (!active || !payload?.length) return null
  const p = payload[0].payload
  return (
    <div style={{ background: 'var(--c-surface)', border: '1px solid var(--c-border)', borderRadius: 8, padding: '8px 10px',
                  fontSize: 12, boxShadow: theme.shadow.md, maxWidth: 260 }}>
      <div style={{ fontWeight: 700, color: theme.color.text }}>{fmtDateTime(p.timestamp)}</div>
      <div style={{ color: levelColor(p.risk_band), fontWeight: 700, margin: '2px 0' }}>
        {(p.probability * 100).toFixed(1)}/100 · {p.risk_band}
      </div>
      {p.change != null && (
        <div style={{ color: theme.color.text2 }}>
          Change: {p.change > 0 ? '+' : ''}{(p.change * 100).toFixed(1)} pts{p.significant ? ' (significant)' : ''}
        </div>
      )}
      {Object.entries(p.changed_inputs).map(([k, [a, b]]) => (
        <div key={k} style={{ color: theme.color.text2 }}>{FEATURE_LABELS[k] ?? k}: {a ?? '∅'} → {b ?? '∅'}</div>
      ))}
      {p.model_changed && <div style={{ color: theme.color.warning }}>Model version changed</div>}
      <div style={{ color: theme.color.muted, marginTop: 2 }}>
        {p.trigger === 'data_update' ? 'Recorded after a data update' : 'Recorded on review'}{p.computed_by ? ` · ${p.computed_by}` : ''}
      </div>
    </div>
  )
}

export default function RiskEvolution({ history, bands, significant }: Props) {
  const [period, setPeriod] = useState<(typeof PERIODS)[number]['id']>('all')
  const [compareId, setCompareId] = useState<number | null>(null)

  const data = useMemo(() => {
    const days = PERIODS.find(p => p.id === period)!.days
    // eslint-disable-next-line react-hooks/purity
    const cutoff = days === Infinity ? -Infinity : Date.now() - days * 86400_000
    return history.map(h => ({ ...h, t: new Date(h.timestamp).getTime() })).filter(h => h.t >= cutoff)
  }, [history, period])

  const current = history[history.length - 1]
  const compare = history.find(h => h.id === compareId) ?? (history.length > 1 ? history[history.length - 2] : null)

  if (history.length === 0) {
    return <Empty text="No prediction has been recorded for this patient yet." />
  }

  const maxY = Math.min(1, Math.max(bands.high + 0.1, ...data.map(d => d.probability + 0.08)))

  return (
    <div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        {PERIODS.map(p => (
          <button key={p.id} onClick={() => setPeriod(p.id)} style={{
            padding: '4px 12px', borderRadius: 999, fontSize: 12, fontWeight: 600,
            border: `1px solid ${period === p.id ? theme.color.primary : theme.color.border}`,
            background: period === p.id ? theme.color.primaryBg : theme.color.surface,
            color: period === p.id ? theme.color.primary : theme.color.text2,
          }}>{p.label}</button>
        ))}
        <span style={{ marginLeft: 'auto', fontSize: 11.5, color: theme.color.muted }}>
          {history.length} stored prediction{history.length === 1 ? '' : 's'} · dashed ring = change ≥ {significant * 100} pts or band change
        </span>
      </div>

      {data.length === 0 ? (
        <Empty text="No predictions were recorded in this period." />
      ) : (
        <div style={{ height: 260 }}>
          <ResponsiveContainer>
            <LineChart data={data} margin={{ left: -8, right: 16, top: 10 }}>
              <ReferenceArea y1={0} y2={bands.moderate} fill={levelColor('low')} fillOpacity={0.06} />
              <ReferenceArea y1={bands.moderate} y2={bands.high} fill={levelColor('moderate')} fillOpacity={0.07} />
              <ReferenceArea y1={bands.high} y2={1} fill={levelColor('high')} fillOpacity={0.07} />
              <ReferenceLine y={bands.moderate} stroke={levelColor('moderate')} strokeDasharray="4 4"
                label={{ value: 'moderate', position: 'insideTopRight', fontSize: 10, fill: levelColor('moderate') }} />
              <ReferenceLine y={bands.high} stroke={levelColor('high')} strokeDasharray="4 4"
                label={{ value: 'high', position: 'insideTopRight', fontSize: 10, fill: levelColor('high') }} />
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--c-chart-grid)" />
              <XAxis dataKey="t" type="number" scale="time" domain={data.length === 1 ? ['dataMin - 86400000', 'dataMax + 86400000'] : ['dataMin', 'dataMax']}
                tickFormatter={t => new Date(t).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}
                tick={{ fontSize: 11, fill: 'var(--c-text-muted)' }} />
              <YAxis domain={[0, maxY]} tickFormatter={v => `${Math.round(v * 100)}`} tick={{ fontSize: 11, fill: 'var(--c-text-muted)' }} />
              <Tooltip content={<TooltipBody />} />
              <Line type="stepAfter" dataKey="probability" stroke={theme.color.primary} strokeWidth={2}
                dot={<Dot />} activeDot={{ r: 6 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      {history.length === 1 ? (
        <div style={{ fontSize: 12, color: theme.color.muted, marginTop: 8 }}>
          Only one prediction is stored. Recording began on {fmtDateTime(history[0].timestamp)}; earlier predictions were not
          stored and are not reconstructed. A new point is added whenever the model inputs (MELD, cold ischemia time) or the model change.
        </div>
      ) : (
        <>
          {/* Compare */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', margin: '14px 0 8px', fontSize: 12.5 }}>
            <span style={{ fontWeight: 600, color: theme.color.text }}>Compare current with</span>
            <select value={compare?.id ?? ''} onChange={e => setCompareId(Number(e.target.value))}
              style={{ padding: '4px 8px', border: `1px solid ${theme.color.border}`, borderRadius: theme.r.sm, fontSize: 12 }}>
              {history.slice(0, -1).map(h => <option key={h.id} value={h.id}>{fmtDateTime(h.timestamp)} — {(h.probability * 100).toFixed(0)}/100</option>)}
            </select>
          </div>
          {compare && current && <Comparison a={compare} b={current} />}

          {/* History table */}
          <div style={{ overflowX: 'auto', marginTop: 12, border: `1px solid ${theme.color.border}`, borderRadius: theme.r.md }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr>
                <th style={TH}>Recorded</th><th style={TH}>Score</th><th style={TH}>Band</th><th style={TH}>Change</th>
                <th style={TH}>Inputs changed</th><th style={TH}>Trigger</th>
              </tr></thead>
              <tbody>
                {[...history].reverse().map(h => (
                  <tr key={h.id} style={{ background: h.significant ? 'var(--c-warning-bg)' : undefined }}>
                    <td style={TD}>{fmtDateTime(h.timestamp)}</td>
                    <td style={{ ...TD, fontWeight: 700, color: levelColor(h.risk_band) }}>{(h.probability * 100).toFixed(1)}/100</td>
                    <td style={TD}>{h.risk_band}{h.band_changed ? ' ⟵ changed' : ''}</td>
                    <td style={TD}>{h.change == null ? '—' : `${h.change > 0 ? '+' : ''}${(h.change * 100).toFixed(1)} pts`}</td>
                    <td style={{ ...TD, whiteSpace: 'normal' }}>
                      {Object.keys(h.changed_inputs).length === 0 ? (h.model_changed ? 'Model updated' : '—')
                        : Object.entries(h.changed_inputs).map(([k, [a, b]]) => `${FEATURE_LABELS[k] ?? k} ${a ?? '∅'}→${b ?? '∅'}`).join(', ')}
                    </td>
                    <td style={TD}>{h.trigger === 'data_update' ? 'Data update' : 'Review'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}

function Comparison({ a, b }: { a: PredictionHistoryPoint; b: PredictionHistoryPoint }) {
  const d = b.probability - a.probability
  const keys = Array.from(new Set([...Object.keys(a.inputs), ...Object.keys(b.inputs)]))
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
      {[{ h: a, title: 'Previous' }, { h: b, title: 'Current' }].map(({ h, title }) => (
        <div key={title} style={{ border: `1px solid ${theme.color.border}`, borderRadius: theme.r.md, padding: '10px 12px' }}>
          <div style={{ fontSize: 11, color: theme.color.muted }}>{title} · {fmtDateTime(h.timestamp)}</div>
          <div style={{ fontSize: 20, fontWeight: 800, color: levelColor(h.risk_band) }}>{(h.probability * 100).toFixed(1)}/100</div>
          {keys.map(k => <div key={k} style={{ fontSize: 12, color: theme.color.text2 }}>{FEATURE_LABELS[k] ?? k}: {h.inputs[k] ?? '∅'}</div>)}
        </div>
      ))}
      <div style={{ border: `1px solid ${theme.color.border}`, borderRadius: theme.r.md, padding: '10px 12px' }}>
        <div style={{ fontSize: 11, color: theme.color.muted }}>Difference</div>
        <div style={{ fontSize: 20, fontWeight: 800, color: d > 0 ? theme.color.danger : d < 0 ? theme.color.success : theme.color.text2 }}>
          {d > 0 ? '+' : ''}{(d * 100).toFixed(1)} pts
        </div>
        <div style={{ fontSize: 12, color: theme.color.text2 }}>
          {a.risk_band === b.risk_band ? `Band unchanged (${b.risk_band})` : `Band ${a.risk_band} → ${b.risk_band}`}
        </div>
        {a.model_version !== b.model_version && <div style={{ fontSize: 12, color: theme.color.warning }}>Different model versions</div>}
      </div>
    </div>
  )
}

function Empty({ text }: { text: string }) {
  return <div style={{ padding: '28px 12px', textAlign: 'center', fontSize: 13, color: theme.color.muted }}>{text}</div>
}
