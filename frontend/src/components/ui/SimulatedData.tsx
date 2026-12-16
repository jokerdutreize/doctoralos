import type { ReactNode } from 'react'
import { theme } from '../../styles/theme'
import Card from './Card'
import { SIMULATED_DATA_ENABLED } from '../../config/simulatedData'

export function SimulatedBanner() {
  return (
    <div role="alert" style={{ background: '#FFF3E0', border: '1px solid #E65100', color: '#BF360C', borderRadius: theme.r.md,
                               padding: '8px 14px', fontSize: 12.5, fontWeight: 700, margin: '0 0 14px' }}>
      SIMULATED DATA: generated for demonstration, not this patient's record. Do not use for clinical decisions.
    </div>
  )
}

export function NotAvailable({ title, reason }: { title: string; reason: string }) {
  return (
    <div className="dtl-page">
      <Card>
        <div style={{ textAlign: 'center', padding: '36px 16px' }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: theme.color.text }}>{title}: not available</div>
          <div style={{ fontSize: 13, color: theme.color.text2, marginTop: 6, maxWidth: 560, marginInline: 'auto', lineHeight: 1.6 }}>
            {reason}
          </div>
        </div>
      </Card>
    </div>
  )
}

/**
 * Route/tab guard for features that only have simulated data. Used on the route
 * element itself, so opening the URL directly shows the same notice.
 */
export default function SimulatedOnly({ title, reason, children }: { title: string; reason: string; children: ReactNode }) {
  if (!SIMULATED_DATA_ENABLED) return <NotAvailable title={title} reason={reason} />
  return <><div style={{ padding: '16px 16px 0' }}><SimulatedBanner /></div>{children}</>
}
