import { useParams } from 'react-router-dom'
import { useFetch } from '../../hooks/useFetch'
import { getRiskOverview, type RiskOverview } from '../../api/predictions'
import { theme } from '../../styles/theme'
import { levelColor, levelBg } from '../../utils/format'
import Card from '../../components/ui/Card'
import LoadingSpinner from '../../components/ui/LoadingSpinner'
import { Button, fmtDateTime } from '../../components/ui/Form'
import RiskCards from '../../components/risk/RiskCards'
import RiskEvolution from '../../components/risk/RiskEvolution'
import FactorExplainer from '../../components/risk/FactorExplainer'
import DataTransparency from '../../components/risk/DataTransparency'
import ModelLimitations from '../../components/risk/ModelLimitations'

/**
 * Patient profile › Risk Prediction. Quantitative model outputs only — the
 * interpretive insights live in the AI Insights tab. The patient id always
 * comes from the URL, so refresh/back/forward keep the right patient.
 */
const SECTIONS = [
  { id: 'risk-current',  label: 'Current risk' },
  { id: 'risk-history',  label: 'Evolution' },
  { id: 'risk-factors',  label: 'Risk factors' },
  { id: 'risk-data',     label: 'Data & model' },
]

export default function RiskTab() {
  const { id } = useParams<{ id: string }>()
  const { data, error, loading, reload: execute } = useFetch<RiskOverview>(id, () => getRiskOverview(id!))

  if (loading) {
    return <LoadingSpinner fullPage label="Computing risk assessment…" />
  }
  if (error || !data) {
    return (
      <div className="dtl-page">
        <Card title="Risk assessment unavailable">
          <div style={{ fontSize: 13, color: theme.color.danger, marginBottom: 12 }}>{error}</div>
          <Button onClick={execute}>Try again</Button>
        </Card>
      </div>
    )
  }

  const d = data
  const mortality = d.risks.find(r => r.risk_type === 'mortality')!
  const missing = d.transparency.missing_model_inputs.length + d.transparency.missing_clinical_fields.length

  return (
    <div className="dtl-page" style={{ maxWidth: 1400 }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 12, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 12.5, color: theme.color.text2 }}>
          Quantitative model outputs for this patient · computed {fmtDateTime(d.computed_at)}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {mortality.status === 'available' && (
            <span style={{ fontSize: 12, fontWeight: 700, padding: '5px 12px', borderRadius: 999,
                           background: levelBg(mortality.risk_band!), color: levelColor(mortality.risk_band!) }}>
              ● {mortality.risk_band!.toUpperCase()} MORTALITY SCORE
            </span>
          )}
          {missing > 0 && (
            <a href="#risk-data" style={{ fontSize: 12, fontWeight: 700, padding: '5px 12px', borderRadius: 999,
                                          background: 'var(--c-warning-bg)', color: theme.color.warning }}>
              ⚠ {missing} missing data item{missing > 1 ? 's' : ''}
            </a>
          )}
          <Button size="sm" onClick={execute}>↻ Refresh</Button>
        </div>
      </div>

      {d.model && <ModelLimitations intendedUse={d.model.intended_use} limitations={d.model.limitations} />}

      {/* Section nav */}
      <nav style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 16, position: 'sticky', top: 0, zIndex: 5,
                    padding: '6px 0', background: 'var(--c-bg)' }}>
        {SECTIONS.map(s => (
          <a key={s.id} href={`#${s.id}`} onClick={e => {
            e.preventDefault(); document.getElementById(s.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }} style={{ fontSize: 12, fontWeight: 600, padding: '5px 12px', borderRadius: 999, color: theme.color.text2,
                      background: theme.color.surface, border: `1px solid ${theme.color.border}` }}>{s.label}</a>
        ))}
      </nav>

      <Section id="risk-current" title="1 · Current predicted risk"
        subtitle="One exploratory model (mortality, internal validation only). Rejection and infection show why no prediction exists.">
        <RiskCards risks={d.risks} />
      </Section>

      <Section id="risk-history" title="2 · Risk evolution"
        subtitle="Stored predictions only — a point is recorded when the inputs or the model change. Nothing is back-filled.">
        <Card noPad bodyStyle={{ padding: 16 }}>
          <RiskEvolution history={d.history} bands={d.thresholds.bands} significant={d.thresholds.significant} />
        </Card>
      </Section>

      <Section id="risk-factors" title="3 · Risk factor breakdown"
        subtitle="What drives this patient's mortality score — expand a factor for its value, reference range and caveats.">
        <Card noPad bodyStyle={{ padding: 16 }}>
          <FactorExplainer risk={mortality} />
        </Card>
      </Section>

      <Section id="risk-data" title="4 · Data & model transparency"
        subtitle="Exactly what the prediction used, what is missing, and how the model was evaluated.">
        <Card noPad bodyStyle={{ padding: 16 }}>
          <DataTransparency data={d} />
        </Card>
      </Section>
    </div>
  )
}

function Section({ id, title, subtitle, children }: { id: string; title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <section id={id} style={{ marginBottom: 22, scrollMarginTop: 48 }}>
      <div style={{ marginBottom: 10 }}>
        <h2 style={{ fontSize: 15, fontWeight: 700, color: theme.color.text, margin: 0 }}>{title}</h2>
        {subtitle && <div style={{ fontSize: 12, color: theme.color.muted, marginTop: 2 }}>{subtitle}</div>}
      </div>
      {children}
    </section>
  )
}

