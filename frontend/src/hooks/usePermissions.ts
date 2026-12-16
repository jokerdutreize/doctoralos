import { useCallback, useMemo } from 'react'
import { useAuth } from '../contexts/AuthContext'

/**
 * Permission keys mirror core/accounts/rbac.py. The UI uses them only to
 * decide what to *show*; the API enforces every one of them independently.
 */
export type Permission =
  | 'patients.view_all' | 'patients.view_clinical' | 'patients.create'
  | 'patients.edit_demographics' | 'patients.edit_clinical'
  | 'patients.archive' | 'patients.assign'
  | 'analytics.platform' | 'audit.view' | 'users.manage'

export function usePermissions() {
  const { doctor } = useAuth()
  const perms = useMemo(() => new Set(doctor?.permissions ?? []), [doctor])
  const isSuperAdmin = doctor?.role === 'super_admin'

  const can = useCallback((p: Permission) => perms.has(p), [perms])
  const canAny = useCallback((...ps: Permission[]) => ps.some(p => perms.has(p)), [perms])

  return {
    can, canAny, isSuperAdmin, role: doctor?.role,
    canEditPatient: perms.has('patients.edit_demographics') || perms.has('patients.edit_clinical'),
  }
}
