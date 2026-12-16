import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid,
  AreaChart, Area, PieChart, Pie, Cell, Legend,
} from 'recharts'
import { adminApi, type PlatformStats } from '../../api/admin'
import { useAsync } from '../../hooks/useAsync'
import { useAuth } from '../../contexts/AuthContext'
import { theme } from '../../styles/theme'
import Card from '../../components/ui/Card'
import LoadingSpinner from '../../components/ui/LoadingSpinner'
import ActivityFeed from '../../components/admin/ActivityFeed'
import { Button, PageHeader, ROLE_COLORS } from '../../components/ui/Form'

const tooltipStyle = {
  contentStyle: { background: 'var(--c-surface)', border: '1px solid var(--c-border)', borderRadius: 8, fontSize: 12 },
  labelStyle: { color: 'var(--c-text)', fontWeight: 600 },
}

function Kpi({ label, value, sub, accent, onClick }:
  { label: string; value: number | string; sub?: string; accent?: string; onClick?: () => void }) {
  return (
    <div onClick={onClick} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined}
      onKeyDown={e => { if (onClick && (e.key === 'Enter' || e.key === ' ')) onClick() }}
      style={{
        background: theme.color.surface, border: `1px solid ${theme.color.border}`, borderRadius: theme.r.lg,
        boxShadow: theme.shadow.sm, padding: '16px 18px', cursor: onClick ? 'pointer' : 'default',
        borderTop: `3px solid ${accent ?? theme.color.primary}`,
      }}>
      <div style={{ fontSize: 11.5, fontWeight: 600, color: theme.color.text2 }}>{label}</div>
      <div style={{ fontSize: 28, fontWeight: 700, color: theme.color.text, lineHeight: 1.15, marginTop: 6 }}>{value}</div>
      {sub && <div style={{ fontSize: 11.5, color: theme.color.muted, marginTop: 3 }}>{sub}</div>}
    </div>
  )
}

export default function AdminDashboard() {
  const navigate = useNavigate()
  const { doctor } = useAuth()
  const fetcher = useCallback(() => adminApi.platformStats(), [])
  const { state, execute } = useAsync<PlatformStats>(fetcher)

  if (state.status === 'loading' || state.status === 'idle') return <LoadingSpinner fullPage label="Loading platform overview…" />
  if (state.status === 'error' || !state.data) {
    return (
      <div style={{ padding: 28 }}>
        <div style={{ color: theme.color.danger, fontWeight: 600 }}>Platform overview unavailable</div>
        <div style={{ fontSize: 12, color: theme.color.muted, margin: '6px 0 12px' }}>{state.error}</div>
        <Button onClick={execute}>Retry</Button>
      </div>
    )
  }

  const d = state.data
  const k = d.kpis
  const assignedPct = k.total_patients ? Math.round((k.assigned_patients / k.total_patients) * 100) : 0
  const perDoctor = d.patients_per_doctor.slice(0, 12).map(r => ({ ...r, label: r.doctor_id ? `Dr. ${r.name}` : r.name }))
  const doctorStatus = [
    { name: 'Active', value: k.active_doctors, fill: theme.color.success },
    { name: 'Inactive', value: k.inactive_doctors, fill: '#B0BEC5' },
  ].filter(x => x.value > 0)

  return (
    <div className="dtl-page" style={{ maxWidth: 1500 }}>
      <PageHeader
        title="Platform administration"
        subtitle={`Signed in as ${doctor?.full_name} · Super Administrator`}
        actions={<>
          <Button onClick={() => navigate('/admin/users?new=doctor')}>+ Add doctor</Button>
          <Button variant="primary" onClick={() => navigate('/admin/patients?new=1')}>+ Register patient</Button>
        </>}
      />

      {/* KPI row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12, marginBottom: 18 }}>
        <Kpi label="Registered patients" value={k.total_patients} sub={`${k.archived_patients} archived`}
             onClick={() => navigate('/admin/patients')} />
        <Kpi label="New patients (30 d)" value={k.new_patients_30d} accent="#7C3AED" sub="Registered in the last 30 days" />
        <Kpi label="Assigned patients" value={k.assigned_patients} accent={theme.color.success} sub={`${assignedPct}% of active records`} />
        <Kpi label="Unassigned patients" value={k.unassigned_patients} accent={k.unassigned_patients ? theme.color.warning : theme.color.success}
             sub={k.unassigned_patients ? 'Need a doctor — click to assign' : 'Every patient has a doctor'}
             onClick={() => navigate('/admin/patients?doctor=unassigned')} />
        <Kpi label="Active doctors" value={k.active_doctors} accent={theme.color.primary}
             sub={`${k.inactive_doctors} deactivated`} onClick={() => navigate('/admin/users?tab=doctors')} />
        <Kpi label="Staff members" value={k.staff_members} accent={theme.color.accent} sub="Active non-doctor accounts"
             onClick={() => navigate('/admin/users?tab=staff')} />
        <Kpi label="Actions (24 h)" value={k.actions_24h} accent="#455A64"
             sub={k.failed_logins_24h ? `${k.failed_logins_24h} failed sign-in${k.failed_logins_24h > 1 ? 's' : ''}` : 'No failed sign-ins'}
             onClick={() => navigate('/audit')} />
      </div>

      {/* Charts row 1 */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 460px), 1fr))', gap: 14, marginBottom: 14 }}>
        <Card title="Patients per doctor" subtitle="Active (non-archived) patients by assigned doctor"
          action={<Button size="sm" variant="subtle" onClick={() => navigate('/admin/users?tab=doctors')}>Manage →</Button>}>
          <div style={{ height: Math.max(220, perDoctor.length * 34) }}>
            <ResponsiveContainer>
              <BarChart data={perDoctor} layout="vertical" margin={{ left: 8, right: 24 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--c-chart-grid)" />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--c-text-muted)' }} />
                <YAxis type="category" dataKey="label" width={130} tick={{ fontSize: 11.5, fill: 'var(--c-text-2)' }} />
                <Tooltip {...tooltipStyle} cursor={{ fill: 'var(--c-primary-bg)' }} />
                <Bar dataKey="count" name="Patients" radius={[0, 4, 4, 0]}>
                  {perDoctor.map((r, i) => (
                    <Cell key={i} fill={r.doctor_id === null ? theme.color.warning : r.is_active ? theme.color.primary : '#B0BEC5'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card title="Patient registrations" subtitle="New patient records per month (last 12 months)">
          <div style={{ height: 260 }}>
            <ResponsiveContainer>
              <AreaChart data={d.registrations_by_month} margin={{ left: -16, right: 8, top: 8 }}>
                <defs>
                  <linearGradient id="regFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={theme.color.primary} stopOpacity={0.35} />
                    <stop offset="100%" stopColor={theme.color.primary} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--c-chart-grid)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--c-text-muted)' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--c-text-muted)' }} />
                <Tooltip {...tooltipStyle} />
                <Area type="monotone" dataKey="count" name="Registrations" stroke={theme.color.primary} strokeWidth={2} fill="url(#regFill)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      {/* Charts row 2 */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 14, marginBottom: 14 }}>
        <Card title="Doctor accounts" subtitle="Active vs deactivated">
          <div style={{ height: 220 }}>
            <ResponsiveContainer>
              <PieChart>
                <Pie data={doctorStatus} dataKey="value" nameKey="name" innerRadius={52} outerRadius={80} paddingAngle={2}>
                  {doctorStatus.map(s => <Cell key={s.name} fill={s.fill} />)}
                </Pie>
                <Tooltip {...tooltipStyle} />
                <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card title="Accounts by role">
          <div style={{ height: 220 }}>
            <ResponsiveContainer>
              <PieChart>
                <Pie data={d.users_by_role} dataKey="count" nameKey="label" innerRadius={52} outerRadius={80} paddingAngle={2}>
                  {d.users_by_role.map(r => <Cell key={r.role} fill={(ROLE_COLORS[r.role] ?? ROLE_COLORS.researcher).fg} />)}
                </Pie>
                <Tooltip {...tooltipStyle} />
                <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card title="Administrative activity" subtitle="Audited actions per day (14 days)">
          <div style={{ height: 220 }}>
            <ResponsiveContainer>
              <BarChart data={d.activity_by_day} margin={{ left: -20, right: 4, top: 8 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--c-chart-grid)" />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: 'var(--c-text-muted)' }} interval={1} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--c-text-muted)' }} />
                <Tooltip {...tooltipStyle} cursor={{ fill: 'var(--c-primary-bg)' }} />
                <Bar dataKey="count" name="Actions" fill={theme.color.accent} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      <Card title="Recent platform activity" subtitle="Latest audited actions across all accounts"
        action={<Button size="sm" variant="subtle" onClick={() => navigate('/audit')}>Full activity log →</Button>}>
        <ActivityFeed items={d.recent_activity} />
      </Card>
    </div>
  )
}
