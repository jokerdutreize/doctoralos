import { theme } from '../../styles/theme'
import { TD, TH, fmtDateTime } from '../ui/Form'
import type { RiskOverview } from '../../api/predictions'

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ border: `1px solid ${theme.color.border}`, borderRadius: theme.r.md, padding: '12px 14px', minWidth: 0 }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, color: theme.color.text, marginBottom: 8 }}>{title}</div>
      {children}
    </div>
  )
}

function KV({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '5px 0', fontSize: 12,
                  borderBottom: `1px solid ${theme.color.border}` }}>
      <span style={{ color: theme.color.muted, flexShrink: 0 }}>{k}</span>
      <span style={{ color: theme.color.text, textAlign: 'right' }}>{v}</span>
    </div>
  )
}

function Chip({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: 'neutral' | 'warning' }) {
  return (
    <span style={{ display: 'inline-block', margin: '0 6px 6px 0', padding: '2px 8px', borderRadius: 999, fontSize: 11.5,
                   background: tone === 'warning' ? 'var(--c-warning-bg)' : theme.color.bg,
                   color: tone === 'warning' ? theme.color.warning : theme.color.text2,
                   border: `1px solid ${theme.color.border}` }}>{children}</span>
  )
}

export default function DataTransparency({ data }: { data: RiskOverview }) {
  const t = data.transparency
  const m = data.model
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', gap: 12 }}>
      <Panel title="Data used for this prediction">
        {t.inputs_used.length === 0 ? (
          <div style={{ fontSize: 12, color: theme.color.muted }}>No prediction could be made — see missing inputs.</div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={TH}>Input</th><th style={TH}>Value</th><th style={TH}>Source</th></tr></thead>
            <tbody>
              {t.inputs_used.map(i => (
                <tr key={i.key}>
                  <td style={{ ...TD, color: theme.color.text, fontWeight: 600 }}>{i.label}</td>
                  <td style={TD}>{i.value}{i.unit ? ` ${i.unit}` : ''}</td>
                  <td style={{ ...TD, whiteSpace: 'normal', fontSize: 11.5 }}>{i.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div style={{ marginTop: 10 }}>
          <KV k="Prediction timestamp" v={fmtDateTime(data.risks[0]?.last_prediction_at ?? data.computed_at)} />
          <KV k="Patient record last updated" v={fmtDateTime(t.record_last_updated)} />
          <KV k="Operation date" v={t.operation_date ?? '—'} />
        </div>
        {t.available_not_used.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <div style={{ fontSize: 11, color: theme.color.muted, marginBottom: 6 }}>Recorded but not used by the model</div>
            {t.available_not_used.map(a => <Chip key={a.field}>{a.label}: {String(a.value)}</Chip>)}
          </div>
        )}
      </Panel>

      <Panel title="Missing data">
        {t.missing_model_inputs.length > 0 && (
          <div style={{ marginBottom: 8 }}>
            <div style={{ fontSize: 11, color: theme.color.danger, fontWeight: 600, marginBottom: 6 }}>Required model inputs</div>
            {t.missing_model_inputs.map(x => <Chip key={x.field} tone="warning">{x.label}</Chip>)}
          </div>
        )}
        <div style={{ fontSize: 11, color: theme.color.muted, marginBottom: 6 }}>Clinical fields not recorded</div>
        {t.missing_clinical_fields.length === 0
          ? <div style={{ fontSize: 12, color: theme.color.success, marginBottom: 8 }}>All checked fields are recorded.</div>
          : t.missing_clinical_fields.map(x => <Chip key={x.field} tone="warning">{x.label}{x.note ? ` (${x.note})` : ''}</Chip>)}
        <div style={{ fontSize: 11, color: theme.color.muted, margin: '8px 0 6px' }}>Lab analytes never recorded</div>
        {t.labs.never_recorded.length === 0
          ? <div style={{ fontSize: 12, color: theme.color.success }}>None.</div>
          : t.labs.never_recorded.map(x => <Chip key={x}>{x}</Chip>)}
      </Panel>

      <Panel title="Latest clinical measurements">
        <KV k="Latest lab phase" v={t.latest_measurement.phase ?? 'No lab results recorded'} />
        <KV k="Measurement date" v={t.latest_measurement.date ?? <span style={{ color: theme.color.warning }}>Not recorded</span>} />
        {t.latest_measurement.note && (
          <div style={{ fontSize: 11.5, color: theme.color.text2, marginTop: 8, lineHeight: 1.5 }}>{t.latest_measurement.note}</div>
        )}
        {t.labs.phases.length > 0 && (
          <div style={{ overflowX: 'auto', marginTop: 10 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={TH}>Phase</th><th style={TH}>Date</th><th style={TH}>Analytes recorded</th></tr></thead>
              <tbody>
                {t.labs.phases.map(p => (
                  <tr key={p.timepoint}>
                    <td style={TD}>{p.label}</td>
                    <td style={TD}>{p.date ?? '—'}</td>
                    <td style={{ ...TD, whiteSpace: 'normal' }}>{p.recorded.join(', ') || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel title="Model & validation">
        {!m ? (
          <div style={{ fontSize: 12, color: theme.color.danger }}>Model artifact not deployed on this server.</div>
        ) : (<>
          <KV k="Model" v={m.name} />
          <KV k="Version" v={<code style={{ fontSize: 11.5 }}>{m.version}</code>} />
          <KV k="Algorithm" v={m.algorithm} />
          <KV k="Inputs" v={m.features.map(f => f.label).join(', ')} />
          <KV k="Trained" v={fmtDateTime(m.trained_at)} />
          <KV k="Training cohort" v={`${m.n_total} patients · ${m.n_events} deaths${m.observed_event_rate != null ? ` (${(m.observed_event_rate * 100).toFixed(1)}%)` : ''}`} />
          <KV k="Validation" v={m.validation.method} />
          <KV k="Discrimination" v={`AUC ${m.validation.cv_auc.toFixed(2)}`} />
          <KV k="External validation" v={m.validation.external_validation ? 'Yes' : <span style={{ color: theme.color.warning }}>None</span>} />
          <KV k="Band thresholds" v={`moderate ≥ ${m.band_thresholds.moderate * 100}%, high ≥ ${m.band_thresholds.high * 100}%`} />
          <div style={{ fontSize: 11.5, color: theme.color.text2, marginTop: 8, lineHeight: 1.5 }}>
            <strong>Calibration:</strong> {m.validation.calibration}
          </div>
          <div style={{ fontSize: 11.5, color: theme.color.warning, marginTop: 6, lineHeight: 1.5 }}>{m.caveat}</div>
        </>)}
        <div style={{ fontSize: 11.5, color: theme.color.text2, marginTop: 10, lineHeight: 1.5 }}>
          <strong>Rejection & infection:</strong> no model exists. Rejection lacks labelled outcomes (insufficient training data);
          infection has no outcome field in the database (no outcome data).
        </div>
      </Panel>
    </div>
  )
}
