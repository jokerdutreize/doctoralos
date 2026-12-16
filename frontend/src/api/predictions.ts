import { apiFetch } from './client'
import type { MortalityRiskResponse, RiskUnavailableResponse, RiskLevel } from '../types'

export function getMortalityRisk(patientId: number | string): Promise<MortalityRiskResponse | RiskUnavailableResponse> {
  return apiFetch(`/predictions/patient/${patientId}/mortality-risk/`)
}

export function getRejectionRisk(patientId: number | string): Promise<RiskUnavailableResponse> {
  return apiFetch(`/predictions/patient/${patientId}/rejection-risk/`)
}

export function getInfectionRisk(patientId: number | string): Promise<RiskUnavailableResponse> {
  return apiFetch(`/predictions/patient/${patientId}/infection-risk/`)
}

// ── Decision-support overview (core/predictions/services.py) ─────────────────

export type RiskStatus = 'available' | 'missing_input' | 'model_unavailable'
  | 'insufficient_training_data' | 'no_outcome_data' | 'data_under_verification'

export interface RiskFactorDetail {
  key: string; label: string; value: number; unit: string; source: string | null
  reference: string | null; reference_low: number | null; reference_high: number | null
  explanation: string | null; caveat: string | null
  training_mean: number; training_sd: number; z_score: number; outside_training_distribution: boolean
  cohort_percentile: number | null; coefficient: number; log_odds_contribution: number
  contribution_pct: number; direction: 'increases_risk' | 'decreases_risk'; warnings: string[]
}

export interface RiskTrend {
  direction: 'increasing' | 'decreasing' | 'stable' | null
  previous: number | null; previous_band?: RiskLevel; previous_at: string | null; change: number | null
}

export interface RiskAssessment {
  risk_type: 'mortality' | 'rejection' | 'infection'
  label: string; status: RiskStatus; status_label: string
  reason?: string; data_needed?: string
  missing_inputs?: { field: string; label: string }[]
  flagged_inputs?: { field: string; code: string; description: string; recorded_value: string; source_value: string }[]
  probability?: number; risk_band?: RiskLevel; score_kind?: string; intercept?: number
  cohort_percentile?: number | null
  factors?: RiskFactorDetail[]
  uncertainty?: { available: boolean; reason: string }
  trend?: RiskTrend
  last_prediction_at?: string | null; first_computed_at?: string | null
}

export interface PredictionHistoryPoint {
  id: number; timestamp: string; last_computed_at: string; probability: number; risk_band: RiskLevel
  inputs: Record<string, number>; model_version: string; trigger: string; computed_by: string | null
  change: number | null; significant: boolean; band_changed: boolean; model_changed: boolean
  changed_inputs: Record<string, [number | null, number | null]>
}

export interface Insight { text: string; basis: string; severity: 'info' | 'warning' | 'high' }

export interface ModelCard {
  name: string; version: string | null; algorithm: string
  features: { key: string; label: string }[]
  trained_at: string; n_total: number; n_events: number; observed_event_rate: number | null
  validation: { method: string; cv_auc: number; external_validation: boolean; calibration: string }
  band_thresholds: { moderate: number; high: number }
  caveat: string
  intended_use: string
  limitations: string[]
}

export interface LabPhase {
  timepoint: string; label: string; date: string | null; recorded: string[]; values: Record<string, number>
}

export interface RiskOverview {
  patient: { id: number; patient_id: string; name: string }
  computed_at: string
  risks: RiskAssessment[]
  history: PredictionHistoryPoint[]
  thresholds: { trend: number; significant: number; bands: { moderate: number; high: number } }
  model: ModelCard | null
  transparency: {
    inputs_used: { key: string; label: string; value: number; unit: string; source: string | null }[]
    missing_model_inputs: { field: string; label: string }[]
    missing_clinical_fields: { field: string; label: string; note?: string }[]
    available_not_used: { field: string; label: string; value: string | number }[]
    labs: { phases: LabPhase[]; never_recorded: string[]; dates_recorded: boolean }
    latest_measurement: { phase: string | null; date: string | null; note: string | null }
    record_last_updated: string
    operation_date: string | null
  }
  insights: {
    generated_at: string; method: string
    summary: Insight[]; key_factors: Insight[]; data_gaps: Insight[]; review_areas: Insight[]
  }
}

export function getRiskOverview(patientId: number | string): Promise<RiskOverview> {
  return apiFetch(`/predictions/patient/${patientId}/overview/`)
}

export function getRiskInsights(patientId: number | string): Promise<{
  patient: RiskOverview['patient']; insights: RiskOverview['insights']; labs: RiskOverview['transparency']['labs']
}> {
  return apiFetch(`/predictions/patient/${patientId}/insights/`)
}
