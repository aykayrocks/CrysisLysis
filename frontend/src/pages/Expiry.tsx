import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Clock } from 'lucide-react'
import { Link } from 'react-router'
import { api } from '../api/client'
import type { ExpiringItem, RecommendationsResponse, RecommendationsSummary } from '../api/types'
import { CountUp } from '../components/CountUp'
import { DemoBanner } from '../components/DemoBanner'
import { Pager, SortableTable, type SortableRow } from '../components/SortableTable'
import { ConsumptionBarChart } from '../components/SupplyCharts'
import { useSession } from '../context/SessionContext'

const BUCKET_LABELS = ['Expired', '1-14 d', '15-30 d', '31-45 d', '46-60 d']

export default function Expiry() {
  const { session, sessionError, demoState, openAuth } = useSession()

  const [items, setItems] = useState<ExpiringItem[]>([])
  const [summary, setSummary] = useState<RecommendationsSummary | null>(null)
  const [page, setPage] = useState(0)
  const [total, setTotal] = useState(0)
  const [limit, setLimit] = useState(25)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const loadPage = useCallback(
    async (targetPage: number) => {
      if (!session) {
        setItems([])
        setSummary(null)
        setLoading(false)
        return
      }

      setLoading(true)
      setError(null)
      try {
        const res = await api<RecommendationsResponse<ExpiringItem>>(
          'GET',
          `/api/recommendations?section=expiring&page=${targetPage}`,
        )
        const nextItems = res.items ?? []
        setItems(nextItems)
        setSummary(res.summary)
        setPage(res.page ?? targetPage)
        setTotal(res.total ?? nextItems.length)
        setLimit(res.limit ?? 25)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load expiry watch.')
      } finally {
        setLoading(false)
      }
    },
    [session],
  )

  useEffect(() => {
    void loadPage(0)
  }, [loadPage])

  const effectiveSummary = demoState?.active ? demoState.summary : summary
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, limit)))

  const rows: SortableRow[] = items.map((e) => ({
    key: `${e.facility}-${e.medicine}`,
    sortKeys: [
      e.facility_name.toLowerCase(),
      e.medicine_name.toLowerCase(),
      e.qty,
      e.expiry,
      e.days_left,
      e.at_risk_of_waste,
      e.action.toLowerCase(),
    ],
    cells: [
      e.facility_name,
      e.medicine_name,
      <span className="num">{e.qty.toLocaleString('en-US')}</span>,
      <span className="num">{e.expiry}</span>,
      e.days_left <= 14 ? (
        <span className="badge crit">
          <AlertTriangle size={12} aria-hidden="true" />
          {e.days_left <= 0 ? `${e.days_left}d (Expired)` : `${e.days_left}d`}
        </span>
      ) : (
        <span className="badge warn">
          <Clock size={12} aria-hidden="true" />
          {e.days_left}d
        </span>
      ),
      <span className="num">{e.at_risk_of_waste.toLocaleString('en-US')}</span>,
      e.action,
    ],
  }))

  return (
    <div className="page">
      <header className="page-head">
        <p className="eyebrow">Waste Prevention</p>
        <h1>Expiry</h1>
        <p>
          Stock that current consumption will not finish before it expires. Each stock line holds one
          batch in this dataset, so batch-level exposure equals the stock line.
        </p>
      </header>

      <DemoBanner />

      {!session && sessionError ? (
        <section className="panel">
          <div className="panel-head">
            <h2>Sign in required</h2>
            <span className="badge warn">Session locked</span>
          </div>
          <p className="note" style={{ marginTop: 0 }}>
            {sessionError}
          </p>
          <div className="hero-cta">
            <button type="button" className="btn sm" onClick={() => openAuth('signin')}>
              Sign In
            </button>
            <Link to="/diagnostics" className="btn ghost sm">
              API Diagnostics
            </Link>
          </div>
        </section>
      ) : error ? (
        <section className="panel" role="alert">
          <p className="err-text">{error}</p>
        </section>
      ) : loading || !effectiveSummary ? (
        <div className="dash" style={{ padding: 0 }}>
          <div className="s4 skel" />
          <div className="s4 skel" />
          <div className="s4 skel" />
          <div className="s12 skel" style={{ height: '24rem' }} />
        </div>
      ) : (
        <div className="dash" style={{ padding: 0 }}>
          <div className="stat-bar s12" role="region" aria-label="Expiry summary metrics">
            <div className="stat-item">
              <span className="kpi-label">Lines expiring within 60 days</span>
              <span className="kpi-value warn">
                <CountUp value={effectiveSummary.expiring} />
              </span>
              <span className="kpi-sub">with projected waste exposure</span>
            </div>

            <div className="stat-item">
              <span className="kpi-label">Units at risk of waste</span>
              <span className="kpi-value crit">
                <CountUp value={effectiveSummary.waste_units} />
              </span>
              <span className="kpi-sub">beyond expected consumption</span>
            </div>

            <div className="stat-item">
              <span className="kpi-label">Transfers that could help</span>
              <span className="kpi-value">
                <CountUp value={effectiveSummary.transfers} />
              </span>
              <span className="kpi-sub">also move surplus stock</span>
            </div>
          </div>

          <section className="panel s5" aria-labelledby="exp-chart-title">
            <header className="panel-head">
              <h2 id="exp-chart-title">Expiry timeline</h2>
            </header>
            <ConsumptionBarChart
              labels={BUCKET_LABELS}
              values={effectiveSummary.expiry_buckets}
              ariaLabel="Stock lines by days until expiry"
            />
          </section>

          <section className="panel s7" aria-labelledby="exp-table-title">
            <header className="panel-head">
              <h2 id="exp-table-title">Medicines approaching expiry</h2>
              <span className="badge muted num">{total.toLocaleString('en-US')} lines</span>
            </header>

            <SortableTable
              caption="Expiry watch"
              headers={[
                'Facility',
                'Medicine',
                'On hand',
                'Expiry',
                'Days left',
                'Units at risk',
                'Suggested action',
              ]}
              rows={rows}
              emptyMessage="No stock lines approaching expiry."
            />

            <Pager
              page={page}
              totalPages={totalPages}
              onPageChange={(next) => void loadPage(next)}
            />
          </section>
        </div>
      )}
    </div>
  )
}
