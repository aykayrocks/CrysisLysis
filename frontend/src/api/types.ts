// Hand-written from docs/migration/API_CONTRACT.md. Runtime validation (zod) is added in Phase 2.
export type Role = 'admin' | 'manager' | 'researcher'
export interface Session { username: string; role: Role; facility_id: number | null; visitor?: boolean }
export interface RecommendationsSummary {
  items_tracked: number; at_risk: number; expiring: number; waste_units: number; transfers: number; units_moved: number
  procurement_units: number; procurement_avoided_units: number; simulated: boolean; expiry_buckets: number[]
}
