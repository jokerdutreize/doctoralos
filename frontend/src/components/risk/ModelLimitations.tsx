import { theme } from '../../styles/theme'

/** Mandatory notice wherever the mortality model's output or performance is shown. Text comes from the server. */
export default function ModelLimitations({ intendedUse, limitations }: { intendedUse: string; limitations: string[] }) {
  return (
    <div role="note" style={{ border: `1px solid ${theme.color.warning}55`, background: 'var(--c-warning-bg)',
                              borderRadius: theme.r.md, padding: '10px 14px', marginBottom: 14, fontSize: 12.5,
                              color: theme.color.text2, lineHeight: 1.5 }}>
      <div style={{ fontWeight: 700, color: theme.color.warning, marginBottom: 4 }}>
        ⚠ Exploratory model: not for autonomous clinical decisions
      </div>
      <div style={{ marginBottom: 4 }}>{intendedUse}</div>
      <ul style={{ margin: 0, paddingLeft: 18 }}>
        {limitations.map(l => <li key={l}>{l}</li>)}
      </ul>
    </div>
  )
}
