import type { ReactNode } from 'react'
import { usePermissions, type Permission } from '../../hooks/usePermissions'
import { theme } from '../../styles/theme'

/**
 * Route-level guard. This only controls what the UI renders — the API
 * enforces the same permissions independently.
 */
export default function RequirePermission({ perm, anyOf, superAdmin, children }:
  { perm?: Permission; anyOf?: Permission[]; superAdmin?: boolean; children: ReactNode }) {
  const { can, canAny, isSuperAdmin } = usePermissions()
  const allowed = (superAdmin ? isSuperAdmin : true)
    && (perm ? can(perm) : true)
    && (anyOf ? canAny(...anyOf) : true)
  if (allowed) return <>{children}</>
  return (
    <div style={{ padding: '80px 28px', textAlign: 'center' }}>
      <div style={{ fontSize: 40, marginBottom: 8 }}>🔒</div>
      <div style={{ fontSize: 18, fontWeight: 700, color: theme.color.text }}>Access restricted</div>
      <div style={{ fontSize: 13, color: theme.color.text2, marginTop: 6 }}>
        Your account does not have permission to view this page. Contact a platform administrator if you need access.
      </div>
    </div>
  )
}
