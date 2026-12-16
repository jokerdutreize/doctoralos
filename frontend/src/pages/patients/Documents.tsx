import { theme } from '../../styles/theme'
import Card from '../../components/ui/Card'

/**
 * Patient profile › Documents. There is no document storage in the backend
 * yet, so this tab states that plainly instead of showing placeholder files.
 */
export default function Documents() {
  return (
    <div className="dtl-page">
      <Card>
        <div style={{ textAlign: 'center', padding: '36px 16px' }}>
          <div style={{ fontSize: 34, marginBottom: 6 }} aria-hidden>🗂</div>
          <div style={{ fontSize: 16, fontWeight: 700, color: theme.color.text }}>No documents yet</div>
          <div style={{ fontSize: 13, color: theme.color.text2, marginTop: 6, maxWidth: 520, marginInline: 'auto', lineHeight: 1.6 }}>
            Document storage (reports, consent forms, imaging reports, discharge letters) is not configured on this
            platform yet. Once it is enabled, this patient's documents will be listed here, subject to the same access
            permissions as the rest of the record.
          </div>
        </div>
      </Card>
    </div>
  )
}
