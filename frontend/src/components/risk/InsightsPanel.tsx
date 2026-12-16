import { theme } from '../../styles/theme'
import { fmtDateTime } from '../ui/Form'
import type { Insight, RiskOverview } from '../../api/predictions'

const SEV: Record<Insight['severity'], string> = {
  high: theme.color.danger, warning: theme.color.warning, info: theme.color.primary,
}

function Block({ title, icon, items, empty }: { title: string; icon: string; items: Insight[]; empty: string }) {
  return (
    <div style={{ border: `1px solid ${theme.color.border}`, borderRadius: theme.r.md, padding: '12px 14px', background: theme.color.surface }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: theme.color.text, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
        <span aria-hidden>{icon}</span>{title}
        {items.length > 0 && <span style={{ marginLeft: 'auto', fontSize: 11, color: theme.color.muted, fontWeight: 500 }}>{items.length}</span>}
      </div>
      {items.length === 0 ? (
        <div style={{ fontSize: 12, color: theme.color.muted }}>{empty}</div>
      ) : (
        <ul style={{ listStyle: 'none', display: 'grid', gap: 8 }}>
          {items.map((it, i) => (
            <li key={i} style={{ display: 'flex', gap: 8 }}>
              <span style={{ width: 7, height: 7, borderRadius: '50%', background: SEV[it.severity], flexShrink: 0, marginTop: 6 }} />
              <div>
                <div style={{ fontSize: 12.5, color: theme.color.text, lineHeight: 1.5 }}>{it.text}</div>
                <div style={{ fontSize: 10.5, color: theme.color.muted, marginTop: 1 }}>Based on: {it.basis}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default function InsightsPanel({ insights }: { insights: RiskOverview['insights'] }) {
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 12 }}>
        <Block title="Current risk profile" icon="◎" items={insights.summary} empty="No summary available." />
        <Block title="Most important model factors" icon="⚖" items={insights.key_factors} empty="No model output to explain." />
        <Block title="Missing or outdated information" icon="⧗" items={insights.data_gaps} empty="No data gaps detected in the checked fields." />
        <Block title="Suggested areas for clinical review" icon="⚑" items={insights.review_areas}
          empty="No review flags were triggered by the recorded data." />
      </div>
      <div style={{ fontSize: 11, color: theme.color.muted, marginTop: 10, lineHeight: 1.5 }}>
        {insights.method} These points support, and do not replace, clinical judgement. Generated {fmtDateTime(insights.generated_at)}.
      </div>
    </div>
  )
}
