import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { theme } from '../styles/theme'
import HospitalDashboard from '../components/hospital/HospitalDashboard'

export default function HospitalAnalytics() {
  const { t } = useTranslation()
  return (
    <div>
      <div style={{ padding: '24px 28px 0', display: 'flex', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
       <div style={{ flex: 1, minWidth: 0 }}>
        <h1 style={{ fontSize: 22, fontWeight: 700, color: theme.color.text, margin: '0 0 4px' }}>
          Hospital Analytics
        </h1>
        <div style={{ fontSize: 13, color: theme.color.text2, marginBottom: 20 }}>
          Program-wide statistics and cohort analysis
        </div>
       </div>
        {/* Cohort-level research lives here; per-patient research is a tab in each patient profile. */}
        <Link to="/research" style={{
          fontSize: 13, fontWeight: 600, color: theme.color.primary, textDecoration: 'none',
          border: `1px solid ${theme.color.border}`, borderRadius: theme.r.md, padding: '7px 12px',
          background: theme.color.surface,
        }}>
          {t('nav.researchWorkspace')} →
        </Link>
      </div>
      <HospitalDashboard />
    </div>
  )
}
