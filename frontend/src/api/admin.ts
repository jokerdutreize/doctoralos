/**
 * Super-admin APIs: user management, permission catalogue, platform stats.
 * Every endpoint is enforced server-side (accounts/rbac.py) — these calls
 * fail with 403 for anyone else.
 */
import { apiFetch } from './client'
import type { DoctorRole, WLTPatientList } from '../types'

export interface ManagedUser {
  id:              number
  email:           string
  first_name:      string
  last_name:       string
  full_name:       string
  phone:           string
  role:            DoctorRole
  is_active:       boolean
  last_login:      string | null
  created_at:      string
  updated_at:      string
  doctor_profile:  { specialty: string; license_number: string; hospital: string; department: string } | null
  permission_overrides: Record<string, boolean>
  permissions:     string[]
  patient_count:   number | null
}

export interface UserPage {
  count:    number
  next:     string | null
  previous: string | null
  results:  ManagedUser[]
}

export interface PermissionCatalog {
  permissions: { key: string; label: string; locked: boolean }[]
  roles:       { key: DoctorRole; label: string; defaults: string[]; forbidden: string[]; assignable: boolean }[]
}

export interface DoctorOption {
  id:            number
  full_name:     string
  email:         string
  specialty:     string
  is_active:     boolean
  patient_count: number | null
}

export interface AuditEntry {
  id:             number
  user:           number | null
  user_email:     string | null
  user_name:      string
  user_role:      string | null   // role at the time of the action (null for older entries)
  patient_ref?:   string
  patient_label?: string | null
  action:         string
  action_display: string
  resource_type:  string
  resource_id:    string
  timestamp:      string
  ip_address:     string | null
  changes:        Record<string, unknown>
  description:    string
}

export interface PlatformStats {
  kpis: {
    total_patients: number; archived_patients: number; new_patients_30d: number
    assigned_patients: number; unassigned_patients: number
    active_doctors: number; inactive_doctors: number; staff_members: number
    total_users: number; actions_24h: number; failed_logins_24h: number
  }
  patients_per_doctor:    { doctor_id: number | null; name: string; is_active: boolean | null; count: number }[]
  registrations_by_month: { month: string; label: string; count: number }[]
  activity_by_day:        { date: string; label: string; count: number }[]
  users_by_role:          { role: string; label: string; count: number }[]
  recent_activity:        AuditEntry[]
}

export interface UserListParams {
  page?: number; search?: string; role?: string; is_active?: 'true' | 'false'; ordering?: string
}

export type UserInput = Partial<Omit<ManagedUser, 'id' | 'full_name' | 'permissions' | 'patient_count' |
  'last_login' | 'created_at' | 'updated_at' | 'is_active'>> & { password?: string }

export const adminApi = {
  listUsers(params: UserListParams = {}): Promise<UserPage> {
    const p = new URLSearchParams({ page: String(params.page ?? 1) })
    if (params.search)    p.set('search', params.search)
    if (params.role)      p.set('role', params.role)
    if (params.is_active) p.set('is_active', params.is_active)
    if (params.ordering)  p.set('ordering', params.ordering)
    return apiFetch(`/auth/users/?${p}`)
  },
  getUser(id: number): Promise<ManagedUser> {
    return apiFetch(`/auth/users/${id}/`)
  },
  createUser(data: UserInput): Promise<ManagedUser> {
    return apiFetch('/auth/users/', { method: 'POST', body: JSON.stringify(data) })
  },
  updateUser(id: number, data: UserInput): Promise<ManagedUser> {
    return apiFetch(`/auth/users/${id}/`, { method: 'PATCH', body: JSON.stringify(data) })
  },
  deleteUser(id: number): Promise<void> {
    return apiFetch(`/auth/users/${id}/`, { method: 'DELETE' })
  },
  setActive(id: number, active: boolean): Promise<ManagedUser> {
    return apiFetch(`/auth/users/${id}/${active ? 'activate' : 'deactivate'}/`, { method: 'POST' })
  },
  userPatients(id: number, page = 1): Promise<WLTPatientList> {
    return apiFetch(`/auth/users/${id}/patients/?page=${page}`)
  },
  permissionCatalog(): Promise<PermissionCatalog> {
    return apiFetch('/auth/permissions/')
  },
  doctors(includeInactive = false): Promise<DoctorOption[]> {
    return apiFetch(`/auth/doctors/${includeInactive ? '?include_inactive=true' : ''}`)
  },
  platformStats(): Promise<PlatformStats> {
    return apiFetch('/analytics/platform/')
  },
}
