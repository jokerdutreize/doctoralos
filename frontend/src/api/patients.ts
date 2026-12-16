import { apiFetch } from './client'
import type { WLTPatient, WLTPatientList, PatientTimepoint, ClinicalSummary } from '../types'

export interface PatientAssignment {
  id:               number
  doctor:           number | null
  doctor_name:      string | null
  assigned_by:      number | null
  assigned_by_name: string | null
  assigned_at:      string
  ended_at:         string | null
  note:             string
}

export interface MedicalHistory {
  events: { date: string; kind: string; title: string; detail: string; source: string }[]
  undated_followup: { timepoint: string; label: string; date: string | null; recorded: string[]; notes: string }[]
  diagnoses: { label: string; code: number | null }[]
  narrative: { label: string; text: string }[]
  severity_at_listing: { meld_score: number | null; child_pugh_score: number | null; child_pugh_category: string; bmi: number | null }
  notes: string[]
}

export interface ResearchProfile {
  variables: { title: string; variables: { key: string; label: string; unit: string; value: string | number | null;
    program_percentile: number | null; program_n: number }[] }[]
  completeness: { filled: number; total: number; pct: number }
  comparison_cohort: { label: string; size: number }
  longitudinal: { series: ({ timepoint: string; label: string; date: string | null } & Record<string, number | string | null>)[];
    measured: string[]; dated: boolean }
  outcome: { status: string | null; event: boolean | null; rejection_episodes_recorded: number; rejection_records: number; note: string }
  eligibility: { name: string; eligible: boolean; criteria: string; unmet: string[]; basis: string }[]
}

/** Writable patient fields (see core/patients/serializers.py field groups). */
export type PatientInput = Partial<Record<string, string | number | null>>

export interface PatientListParams {
  page?:    number
  search?:  string
  program?: string   // WHOLE_LIVER | SPLIT_LIVER | LDLT | …
  donor?:   string   // LIVING | DECEASED
  graft?:   string   // LEFT_LOBE | RIGHT_LOBE | …
  risk?:    string   // high | critical
  doctor?:  string   // doctor id | 'unassigned'
  archived?: 'include' | 'only'
  status?:  string
  ordering?: string  // e.g. '-created_at'
}

export const patientsApi = {
  list(pageOrParams: number | PatientListParams = 1, search = ''): Promise<WLTPatientList> {
    let params: PatientListParams
    if (typeof pageOrParams === 'number') {
      params = { page: pageOrParams, search: search || undefined }
    } else {
      params = pageOrParams
    }
    const p = new URLSearchParams({ page: String(params.page ?? 1) })
    if (params.search)  p.set('search',  params.search)
    if (params.program) p.set('program', params.program)
    if (params.donor)   p.set('donor',   params.donor)
    if (params.graft)   p.set('graft',   params.graft)
    if (params.risk)    p.set('risk',    params.risk)
    if (params.doctor)  p.set('doctor',  params.doctor)
    if (params.archived) p.set('archived', params.archived)
    if (params.status)  p.set('status',  params.status)
    if (params.ordering) p.set('ordering', params.ordering)
    return apiFetch(`/patients/?${p}`)
  },

  search(q: string): Promise<{ results: WLTPatient[]; count: number }> {
    return apiFetch(`/patients/search/?q=${encodeURIComponent(q)}`)
  },

  listAll(): Promise<WLTPatientList> {
    return apiFetch('/patients/?page=1&page_size=500')
  },

  get(id: number | string): Promise<WLTPatient> {
    return apiFetch(`/patients/${id}/`)
  },

  critical(limit = 15): Promise<{ results: WLTPatient[]; count: number }> {
    return apiFetch(`/patients/critical/?limit=${limit}`)
  },

  getTimepoints(id: number | string): Promise<PatientTimepoint[]> {
    return apiFetch(`/patients/${id}/timepoints/`)
  },

  clinicalSummary(id: number | string): Promise<ClinicalSummary> {
    return apiFetch(`/patients/${id}/clinical-summary/`)
  },

  // ── Management (server enforces every permission below) ──────────────────
  create(data: PatientInput): Promise<WLTPatient> {
    return apiFetch('/patients/', { method: 'POST', body: JSON.stringify(data) })
  },

  update(id: number, data: PatientInput): Promise<WLTPatient> {
    return apiFetch(`/patients/${id}/`, { method: 'PATCH', body: JSON.stringify(data) })
  },

  archive(id: number, reason = ''): Promise<WLTPatient> {
    return apiFetch(`/patients/${id}/archive/`, { method: 'POST', body: JSON.stringify({ reason }) })
  },

  resolveFlag(id: number, flagId: number, status: 'confirmed' | 'corrected' | 'dismissed', note: string) {
    return apiFetch(`/patients/${id}/data-quality/${flagId}/resolve/`, { method: 'POST', body: JSON.stringify({ status, note }) })
  },

  restore(id: number): Promise<WLTPatient> {
    return apiFetch(`/patients/${id}/restore/`, { method: 'POST' })
  },

  /** Permanent deletion — super admin only, archived records only. */
  remove(id: number): Promise<void> {
    return apiFetch(`/patients/${id}/`, { method: 'DELETE' })
  },

  assign(id: number, doctor: number | null, note = ''): Promise<WLTPatient> {
    return apiFetch(`/patients/${id}/assign/`, { method: 'POST', body: JSON.stringify({ doctor, note }) })
  },

  bulkAssign(ids: number[], doctor: number | null, note = ''): Promise<{ updated: number; total: number }> {
    return apiFetch('/patients/bulk-assign/', {
      method: 'POST', body: JSON.stringify({ patients: ids, doctor, note }),
    })
  },

  medicalHistory(id: number | string): Promise<MedicalHistory> {
    return apiFetch(`/patients/${id}/medical-history/`)
  },

  research(id: number | string): Promise<ResearchProfile> {
    return apiFetch(`/patients/${id}/research/`)
  },

  assignments(id: number): Promise<PatientAssignment[]> {
    return apiFetch(`/patients/${id}/assignments/`)
  },
}
