import { useEffect, useMemo, useState } from 'react'
import Modal from '../ui/Modal'
import { Button, Field, FormGrid, Input, Select, SectionLabel, ROLE_LABELS } from '../ui/Form'
import { adminApi, type ManagedUser, type PermissionCatalog, type UserInput } from '../../api/admin'
import { ApiError } from '../../api/client'
import { useToast } from '../../contexts/ToastContext'
import { theme } from '../../styles/theme'
import type { DoctorRole } from '../../types'

interface Props {
  open:          boolean
  user?:         ManagedUser | null      // null → create
  defaultRole?:  DoctorRole
  catalog:       PermissionCatalog | null
  onClose:       () => void
  onSaved:       (u: ManagedUser) => void
}

const EMPTY = {
  email: '', first_name: '', last_name: '', phone: '', role: 'doctor' as DoctorRole, password: '',
  specialty: '', license_number: '', hospital: '', department: '',
}

/**
 * Create / edit an account and its permissions. The permission grid shows the
 * role defaults; toggling a box stores an override. The server re-validates
 * everything and refuses super-admin grants and locked permissions.
 */
export default function UserFormModal({ open, user, defaultRole = 'doctor', catalog, onClose, onSaved }: Props) {
  const toast = useToast()
  const isEdit = !!user
  const isSuper = user?.role === 'super_admin'
  const [form, setForm] = useState(EMPTY)
  const [overrides, setOverrides] = useState<Record<string, boolean>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setErrors({})
    if (user) {
      setForm({
        email: user.email, first_name: user.first_name, last_name: user.last_name, phone: user.phone ?? '',
        role: user.role, password: '',
        specialty: user.doctor_profile?.specialty ?? '', license_number: user.doctor_profile?.license_number ?? '',
        hospital: user.doctor_profile?.hospital ?? '', department: user.doctor_profile?.department ?? '',
      })
      setOverrides(user.permission_overrides ?? {})
    } else {
      setForm({ ...EMPTY, role: defaultRole })
      setOverrides({})
    }
  }, [open, user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const roleDefaults = useMemo(
    () => new Set(catalog?.roles.find(r => r.key === form.role)?.defaults ?? []),
    [catalog, form.role],
  )

  const forbidden = useMemo(
    () => new Set(catalog?.roles.find(r => r.key === form.role)?.forbidden ?? []),
    [catalog, form.role],
  )

  const effective = (perm: string) => isSuper || (perm in overrides ? overrides[perm] : roleDefaults.has(perm))

  function toggle(perm: string) {
    const next = !effective(perm)
    setOverrides(o => {
      const copy = { ...o }
      if (next === roleDefaults.has(perm)) delete copy[perm]   // back to default → no override
      else copy[perm] = next
      return copy
    })
  }

  function changeRole(role: DoctorRole) {
    setForm(f => ({ ...f, role }))
    setOverrides({})   // overrides are relative to the role; start clean
  }

  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [k]: e.target.value }))

  async function submit() {
    const payload: UserInput = {
      email: form.email.trim(), first_name: form.first_name.trim(), last_name: form.last_name.trim(),
      phone: form.phone.trim(),
    }
    if (!isSuper) { payload.role = form.role; payload.permission_overrides = overrides }
    if (form.password) payload.password = form.password
    if (form.role === 'doctor' || user?.doctor_profile) {
      payload.doctor_profile = {
        specialty: form.specialty, license_number: form.license_number,
        hospital: form.hospital, department: form.department,
      }
    }
    setBusy(true); setErrors({})
    try {
      const saved = isEdit ? await adminApi.updateUser(user!.id, payload) : await adminApi.createUser(payload)
      toast.success(isEdit ? `Account ${saved.email} updated.` : `Account ${saved.email} created.`)
      onSaved(saved); onClose()
    } catch (e) {
      if (e instanceof ApiError) setErrors(e.fields)
      toast.error(e instanceof Error ? e.message : String(e))
    } finally { setBusy(false) }
  }

  const changedCount = Object.keys(overrides).length

  return (
    <Modal open={open} onClose={onClose} width={720}
      title={isEdit ? `Edit account · ${user!.full_name}` : `New ${ROLE_LABELS[form.role]?.toLowerCase() ?? 'user'} account`}
      subtitle={isEdit ? user!.email : 'The account can sign in immediately with the password you set.'}
      footer={<>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" onClick={submit} disabled={busy}>
          {busy ? 'Saving…' : isEdit ? 'Save changes' : 'Create account'}
        </Button>
      </>}
    >
      <SectionLabel>Account</SectionLabel>
      <FormGrid>
        <Field label="First name" error={errors.first_name}><Input value={form.first_name} onChange={set('first_name')} /></Field>
        <Field label="Last name" error={errors.last_name}><Input value={form.last_name} onChange={set('last_name')} /></Field>
        <Field label="Email" error={errors.email}><Input type="email" value={form.email} onChange={set('email')} autoComplete="off" /></Field>
        <Field label="Phone" error={errors.phone}><Input value={form.phone} onChange={set('phone')} /></Field>
        <Field label="Role" error={errors.role}
          hint={isSuper ? 'Super administrators are managed from the server console.' : undefined}>
          <Select value={form.role} onChange={e => changeRole(e.target.value as DoctorRole)} disabled={isSuper}>
            {(catalog?.roles ?? []).filter(r => r.assignable || r.key === form.role).map(r => (
              <option key={r.key} value={r.key} disabled={!r.assignable}>{r.label}</option>
            ))}
          </Select>
        </Field>
        <Field label={isEdit ? 'Reset password' : 'Password'} error={errors.password}
          hint={isEdit ? 'Leave blank to keep the current password' : 'At least 8 characters; not common or numeric-only'}>
          <Input type="password" value={form.password} onChange={set('password')} autoComplete="new-password" />
        </Field>
      </FormGrid>

      {(form.role === 'doctor' || user?.doctor_profile) && (<>
        <SectionLabel>Professional profile</SectionLabel>
        <FormGrid>
          <Field label="Specialty"><Input value={form.specialty} onChange={set('specialty')} /></Field>
          <Field label="License number"><Input value={form.license_number} onChange={set('license_number')} /></Field>
          <Field label="Hospital"><Input value={form.hospital} onChange={set('hospital')} /></Field>
          <Field label="Department"><Input value={form.department} onChange={set('department')} /></Field>
        </FormGrid>
      </>)}

      <SectionLabel>
        Permissions {changedCount > 0 && <span style={{ color: theme.color.warning, textTransform: 'none', letterSpacing: 0 }}>
          · {changedCount} custom override{changedCount > 1 ? 's' : ''}</span>}
      </SectionLabel>
      {errors.permission_overrides && (
        <div style={{ fontSize: 12, color: theme.color.danger, marginBottom: 8 }}>{errors.permission_overrides}</div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 6 }}>
        {(catalog?.permissions ?? []).map(p => {
          const on = effective(p.key)
          const overridden = p.key in overrides
          const blocked = forbidden.has(p.key)
          const disabled = isSuper || p.locked || blocked
          return (
            <label key={p.key} style={{
              display: 'flex', alignItems: 'flex-start', gap: 9, padding: '8px 10px', borderRadius: theme.r.sm,
              border: `1px solid ${overridden ? theme.color.warning + '70' : theme.color.border}`,
              background: overridden ? 'var(--c-warning-bg)' : 'transparent',
              cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled && !on ? 0.55 : 1,
            }}>
              <input type="checkbox" checked={on} disabled={disabled} onChange={() => toggle(p.key)}
                style={{ marginTop: 2, accentColor: theme.color.primary }} />
              <span>
                <span style={{ display: 'block', fontSize: 12.5, color: theme.color.text, fontWeight: 500 }}>{p.label}</span>
                <span style={{ fontSize: 10.5, color: theme.color.muted, fontFamily: 'monospace' }}>
                  {p.key}{p.locked ? ' · super admin only' : blocked ? ` · not allowed for ${ROLE_LABELS[form.role]?.toLowerCase()}s` : overridden ? ' · override' : ' · role default'}
                </span>
              </span>
            </label>
          )
        })}
      </div>
      {changedCount > 0 && !isSuper && (
        <div style={{ marginTop: 8 }}>
          <Button size="sm" variant="subtle" onClick={() => setOverrides({})}>Reset to role defaults</Button>
        </div>
      )}
    </Modal>
  )
}
