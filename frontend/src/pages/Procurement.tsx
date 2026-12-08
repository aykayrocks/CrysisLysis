import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Clock } from 'lucide-react'
import { Link } from 'react-router'
import { api } from '../api/client'
import type {
  DemoState,
  ProcurementItem,
  RecommendationsResponse,
  RecommendationsSummary,
} from '../api/types'
import { CountUp } from '../components/CountUp'
import { DemoBanner } from '../components/DemoBanner'
import { Pager, SortableTable, type SortableRow } from '../components/SortableTable'
import { ConsumptionBarChart } from '../components/SupplyCharts'
import { useSession } from '../context/SessionContext'

export default function Procurement() {
  const { session, sessionError, demoState, setDemoState, openAuth, notify } = useSession()

  const [items, setItems] = useState<ProcurementItem[]>([])
  const [summary, setSummary] = useState<RecommendationsSummary | null>(null)
  const [page, setPage] = useState(0)
  const [total, setTotal] = useState(0)
  const [limit, setLimit] = useState(25)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)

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
        const res = await api<RecommendationsResponse<ProcurementItem>>(
          'GET',
          `/api/recommendations?section=procurement&page=${targetPage}`,
        )
        const nextItems = res.items ?? []
        setItems(nextItems)
        setSummary(res.summary)
        setPage(res.page ?? targetPage)
        setTotal(res.total ?? nextItems.length)
        setLimit(res.limit ?? 25)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load procurement recommendations.')
      } finally {
        setLoading(false)
      }
    },
    [session],
  )

  useEffect(() => {
    void loadPage(0)
  }, [loadPage])

  async function handleDemoDecision(
    item: ProcurementItem,
    status: 'approved' | 'deferred' | 'pending',
  ) {
    const key = `${item.facility}-${item.medicine}`
    setBusyKey(key)
    try {
      const next = await api<DemoState>('POST', '/api/demo/procurement', {
        facility: item.facility,
        medicine: item.medicine,
        status,
      })
      setDemoState(next)
      notify(
        status === 'approved'
          ? `Simulated order approval for ${item.medicine_name} at ${item.facility_name}.`
          : status === 'deferred'
            ? `Simulated deferring order for ${item.medicine_name}.`
            : 'Cleared simulated procurement decision.',
      )
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update demo procurement decision.')
    } finally {
      setBusyKey(null)
    }
  }

  const topOrders = useMemo(
    () => [...items].sort((a, b) => b.order_qty - a.order_qty).slice(0, 8),
    [items],
  )

  const effectiveSummary = demoState?.active ? demoState.summary : summary
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, limit)))
  const decisions = demoState?.procurement ?? {}

  const rows: SortableRow[] = items.map((x) => {
    const key = `${x.facility}-${x.medicine}`
    const decision = decisions[key]
    return {
      key,
      sortKeys: [
        x.facility_name.toLowerCase(),
        x.medicine_name.toLowerCase(),
        x.demand,
        x.on_hand,
        x.covered_by_transfers + x.pending,
        x.order_qty,
        x.urgency,
        0,
        decision ?? 'pending',
      ],
      cells: [
        x.facility_name,
        x.medicine_name,
        <span className="num">{x.demand.toLocaleString('en-US')}</span>,
        <span className="num">{x.on_hand.toLocaleString('en-US')}</span>,
        <span className="num">{(x.covered_by_transfers + x.pending).toLocaleString('en-US')}</span>,
        <span className="num">{x.order_qty.toLocaleString('en-US')}</span>,
        x.urgency === 'Critical' ? (
          <span className="badge crit">
            <AlertTriangle size={12} aria-hidden="true" />
            Critical
          </span>
        ) : (
          <span className="badge warn">
            <Clock size={12} aria-hidden="true" />
            High
          </span>
        ),
        <details className="method-disclosure">
          <summary>Why</summary>
          <p>{x.why}</p>
        </details>,
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', alignItems: 'center' }}>
          {decision === 'approved' ? (
            <span className="badge ok">
              <CheckCircle2 size={12} aria-hidden="true" />
              Sim. Approved
            </span>
          ) : decision === 'deferred' ? (
            <span className="badge muted">Sim. Deferred</span>
          ) : null}
          <button
            type="button"
            className="btn ghost sm"
            disabled={busyKey === key}
            onClick={() =>
              void handleDemoDecision(x, decision === 'approved' ? 'pending' : 'approved')
            }
          >
            {decision === 'approved' ? 'Undo' : 'Sim. Order'}
          </button>
          <button
            type="button"
            className="btn ghost sm"
            disabled={busyKey === key}
            onClick={() =>
              void handleDemoDecision(x, decision === 'deferred' ? 'pending' : 'deferred')
            }
          >
            {decision === 'deferred' ? 'Undo' : 'Defer'}
          </button>
        </div>,
      ],
    }
  })

  return (
    <div className="page">
      <header className="page-head">
        <p className="eyebrow">Replenishment Planning</p>
        <h1>Procurement</h1>
        <p>
          Order quantities calculated after counting stock on hand, pending transfers, and
          recommended redistribution. Moving existing surplus comes first, so only the net remainder
          is ordered.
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
          <div className="stat-bar s12" role="region" aria-label="Procurement summary metrics">
            <div className="stat-item">
              <span className="kpi-label">Units to order</span>
              <span className="kpi-value">
                <CountUp value={effectiveSummary.procurement_units} />
              </span>
              <span className="kpi-sub">net external orders after transfers</span>
            </div>

            <div className="stat-item">
              <span className="kpi-label">Purchasing avoided</span>
              <span className="kpi-value">
                <CountUp value={effectiveSummary.procurement_avoided_units} />
              </span>
              <span className="kpi-sub">met from existing network surplus</span>
            </div>

            <div className="stat-item">
              <span className="kpi-label">Lines needing an order</span>
              <span className="kpi-value warn">
                <CountUp value={total} />
              </span>
              <span className="kpi-sub">across tracked facilities</span>
            </div>
          </div>

          <section className="panel s5" aria-labelledby="proc-chart-title">
            <header className="panel-head">
              <h2 id="proc-chart-title">Largest orders on this page</h2>
            </header>

            {topOrders.length > 0 ? (
              <ConsumptionBarChart
                labels={topOrders.map((t) => t.medicine_name.split(',')[0].slice(0, 9))}
                values={topOrders.map((t) => t.order_qty)}
                ariaLabel="Largest recommended order quantities"
              />
            ) : (
              <p className="infobox">No procurement orders required on this page.</p>
            )}
          </section>

          <section className="panel s7" aria-labelledby="proc-table-title">
            <header className="panel-head">
              <h2 id="proc-table-title">Order recommendations</h2>
              <span className="badge muted">Simulated sandbox actions</span>
            </header>

            <SortableTable
              caption="Procurement recommendations"
              headers={[
                'Facility',
                'Medicine',
                'Expected demand',
                'On hand',
                'Incoming',
                'Order',
                'Urgency',
                'Why',
                'Demo decision',
              ]}
              rows={rows}
              emptyMessage="No procurement orders needed."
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
