import { apiFetch } from './client'

// Mirrors core/analytics/research.py. Every analysis is either computed from
// recorded data or carries an explicit insufficient/unavailable status.

export interface Bucket { label: string; count: number; pct: number }

export interface Unavailable {
  status: 'insufficient_data' | 'unavailable'
  reason: string
  requires?: string[]
}

export interface SurvivalBase {
  outcome: string; time_origin: string; censoring: string
  n_cohort: number; n_evaluable: number; n_events: number
  excluded: { reason: string; count: number }[]
  requires: string[]
}
export interface SurvivalAvailable extends SurvivalBase {
  status: 'available'
  curve: { month: number; survival: number; ci_low: number; ci_high: number; at_risk: number; events: number; censored: number }[]
  table: { month: number; survival: number; ci_low: number; ci_high: number; at_risk: number }[]
  median_followup_months: number; max_followup_months: number
  observation_period: { first_operation: string; last_operation: string }
  ci_method: string; warning: string | null
}
export type Survival = SurvivalAvailable | (SurvivalBase & Unavailable)

export interface ShapFeature {
  key: string; label: string; unit: string; coefficient: number; direction: string
  mean_abs_shap: number; points: { value: number; shap: number }[]
}
export type Explainability =
  | { status: 'available'; model_version: string | null; method: string; base_value_log_odds: number
      n_explained: number; n_excluded_missing_inputs: number; features: ShapFeature[]
      only_model_features: string; caveat: string }
  | Unavailable

export interface EvaluationBase {
  model_version: string | null; model_name: string; features: string[]; outcome: string
  method: string; n: number; n_events: number; n_non_events: number
  excluded_missing_features: number; cohort: string
  intended_use: string; limitations: string[]
}
export type Evaluation =
  | (EvaluationBase & { status: 'available'; auroc: number; auroc_ci: [number, number]; ci_method: string
      roc: { fpr: number; tpr: number; threshold: number | null }[]; calibration: string; warning: string | null
      delong_ci: [number, number] | null })
  | (Partial<EvaluationBase> & Unavailable)

export interface ResearchWorkspace {
  generated_at: string
  scope: string
  cohort: {
    n: number
    distributions: Record<'program' | 'sex' | 'age' | 'meld' | 'child_pugh' | 'graft_type' | 'operation_year', Bucket[]>
    outcomes: { vital_status: Bucket[]; rejection: Bucket[]; note: string }
    completeness: { key: string; label: string; filled: number; total: number; pct: number }[]
    follow_up: {
      phases: { key: string; label: string; patients: number; dated: number }[]
      with_operation_date: number; with_date_of_death: number; with_last_followup: number; note: string
    }
  }
  survival: Survival
  explainability: Explainability
  evaluation: Evaluation
  data_requirements: { analysis: string; needs: string }[]
}

export const getResearchWorkspace = () => apiFetch<ResearchWorkspace>('/analytics/research/')
