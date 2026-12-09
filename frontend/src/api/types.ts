// Shapes match docs/migration/API_CONTRACT.md from the live Python backend.

export type Role = 'admin' | 'manager' | 'researcher'

export interface Session {
  username: string
  role: Role
  facility_id: number | null
  visitor?: boolean
}

export interface RecommendationsSummary {
  items_tracked: number
  at_risk: number
  expiring: number
  waste_units: number
  transfers: number
  units_moved: number
  procurement_units: number
  procurement_avoided_units: number
  simulated: boolean
  expiry_buckets: number[]
}

export interface RecommendationsResponse<T = unknown> {
  summary: RecommendationsSummary
  items?: T[]
  page?: number
  total?: number
  limit?: number
}

export interface MapFacility {
  id: number
  name: string
  x: number
  y: number
  at_risk: number
  surplus_units: number
}

export interface MapLink {
  src: number
  dst: number
  medicine_name: string
  qty: number
}

export interface MapResponse {
  facilities: MapFacility[]
  links: MapLink[]
}

export interface TransferRecommendation {
  src: number
  src_name: string
  dst: number
  dst_name: string
  medicine: number
  medicine_name: string
  qty: number
  transit_days: number
  km: number
  src_expiry: string
  dst_qty: number
  dst_rate: number
  dst_lead: number
  src_qty: number
  src_safety: number
  src_days_exp: number
}

export interface RiskItem {
  facility: number
  facility_name: string
  medicine: number
  medicine_name: string
  qty: number
  daily_use: number
  cover_days: number
  lead_days: number
  explanation: string
  action: string
  cover_after: number
}

export interface ForecastResponse {
  facility_name: string
  medicine_name: string
  qty: number
  rate: number
  lead_days: number
  safety: number
  expiry: string
  cover: number | null
  projected: number[]
  history: number[]
}

export type AiCategory = 'stockout' | 'transfer' | 'procurement' | 'expiry'

export interface AiCounts {
  stockout: number
  transfer: number
  procurement: number
  expiry: number
}

export interface AiItem {
  id: string
  category: AiCategory
  severity: 'critical' | 'warning' | 'recommended' | string
  title: string
  issue: string
  facility: string
  medicine: string
  facility_id?: number
  medicine_id?: number
  why: string
  action: string
  effect: string
  data: Record<string, string | number>
  transfer?: TransferRecommendation
}

export interface AiResponse {
  counts: AiCounts
  items: AiItem[]
}

export interface TransferRecord {
  id: number
  src: number
  dst: number
  src_name: string
  dst_name: string
  medicine_name: string
  qty: number
  status: 'proposed' | 'executed' | string
}

export interface ProcurementItem {
  facility: number
  facility_name: string
  medicine: number
  medicine_name: string
  order_qty: number
  covered_by_transfers: number
  lead_days: number
  on_hand: number
  pending: number
  demand: number
  urgency: string
  why: string
}

export interface ExpiringItem {
  facility: number
  facility_name: string
  medicine: number
  medicine_name: string
  qty: number
  expiry: string
  days_left: number
  at_risk_of_waste: number
  action: string
}

export interface InventoryItem {
  id: number
  facility_id: number
  facility_name: string
  medicine_name: string
  qty: number
  expiry: string
  safety: number
  rate: number
}

export interface InventoryResponse {
  items: InventoryItem[]
  page: number
  has_more: boolean
}

export interface StockoutEvaluation {
  tp: number
  fp: number
  fn: number
  tn: number
  precision: number
  recall: number
  f1: number
}

export interface EvaluationResponse {
  series: number
  alpha: number
  mae: number
  rmse: number
  wape_pct: number
  naive_mae: number
  stockout: StockoutEvaluation
  operational_8_week_mean?: {
    label: string
    window_weeks: number
    mae: number
    rmse: number
    wape_pct: number
    stockout: StockoutEvaluation
  }
  assumptions: string
}

export interface ExampleResponse {
  facilities: Array<{ id: number; name: string }>
  inventory: Array<{
    facility_id: number
    medicine_name: string
    qty: number
    expiry: string
    rate: number
  }>
  risks: RiskItem[]
  transfers: TransferRecommendation[]
  expiring: ExpiringItem[]
  procurement: ProcurementItem[]
}

export interface MetricsResponse {
  hits: number
  computes: number
  last_ms: number
  ai_calls: number
  ai_cost_usd: number
  max_rss_mb: number
}

export interface AuditEntry {
  id: number
  ts: string
  user_id: number | null
  action: string
  detail: string
}

export interface DemoTransfer {
  id: number
  src: number
  dst: number
  src_name: string
  dst_name: string
  medicine: number
  medicine_name: string
  qty: number
  status: 'proposed' | 'executed'
}

export interface DemoState {
  active: boolean
  inv_overrides: Record<string, number>
  transfers: DemoTransfer[]
  procurement: Record<string, 'approved' | 'deferred'>
  summary: RecommendationsSummary
}
