import {
  ArrowLeftRight,
  Clock,
  FileText,
  LayoutGrid,
  Lightbulb,
  Package,
  ShoppingCart,
  SlidersHorizontal,
  TrendingUp,
  type LucideIcon,
} from 'lucide-react'

export interface NavModule {
  id: string
  path: string
  label: string
  icon: LucideIcon
  summary: string
  plannedEndpoints: string[]
}

export const NAV_MODULES: NavModule[] = [
  {
    id: 'overview',
    path: '/overview',
    label: 'Overview',
    icon: LayoutGrid,
    summary: 'Network readiness, live shortage KPIs, facility topology, and operational entry.',
    plannedEndpoints: ['GET /api/recommendations', 'GET /api/map'],
  },
  {
    id: 'predictions',
    path: '/predictions',
    label: 'Predictions',
    icon: TrendingUp,
    summary: '30-day stockout forecasts, cover vs. supplier lead-time checks, and consumption history.',
    plannedEndpoints: [
      'GET /api/recommendations?section=risks',
      'GET /api/forecast?facility={id}&medicine={id}',
    ],
  },
  {
    id: 'recommendations',
    path: '/recommendations',
    label: 'AI Recommendations',
    icon: Lightbulb,
    summary: 'Prioritized clinical supply alerts across stockout, redistribution, procurement, and expiry.',
    plannedEndpoints: ['GET /api/ai', 'POST /api/transfers', 'POST /api/transfers/{id}/approve'],
  },
  {
    id: 'redistribution',
    path: '/redistribution',
    label: 'Redistribution',
    icon: ArrowLeftRight,
    summary: 'Interactive facility network map, transfer feasibility checks, and human-in-the-loop approvals.',
    plannedEndpoints: [
      'GET /api/map',
      'GET /api/recommendations?section=transfers',
      'GET /api/transfers',
      'POST /api/transfers',
      'POST /api/transfers/{id}/approve',
    ],
  },
  {
    id: 'procurement',
    path: '/procurement',
    label: 'Procurement',
    icon: ShoppingCart,
    summary: 'Net replenishment orders adjusted for pending inbound transfers and urgency tiers.',
    plannedEndpoints: ['GET /api/recommendations?section=procurement'],
  },
  {
    id: 'expiry',
    path: '/expiry',
    label: 'Expiry',
    icon: Clock,
    summary: 'Batch expiry horizon buckets, projected waste exposure, and FEFO mitigation actions.',
    plannedEndpoints: ['GET /api/recommendations?section=expiring'],
  },
  {
    id: 'inventory',
    path: '/inventory',
    label: 'Inventory',
    icon: Package,
    summary: 'Searchable facility stock ledger with role-scoped quantity adjustments and audit trail.',
    plannedEndpoints: ['GET /api/inventory', 'PATCH /api/inventory/{id}'],
  },
  {
    id: 'reports',
    path: '/reports',
    label: 'Reports',
    icon: FileText,
    summary: 'CSV exports for clinical operations, hold-out model evaluation, and worked examples.',
    plannedEndpoints: ['GET /api/report?kind=...', 'GET /api/evaluation', 'GET /api/example'],
  },
  {
    id: 'settings',
    path: '/settings',
    label: 'Settings',
    icon: SlidersHorizontal,
    summary: 'Accessibility preferences, account role details, and connectivity diagnostics.',
    plannedEndpoints: ['GET /api/session', 'GET /api/metrics (admin)', 'GET /api/audit (admin)'],
  },
]
