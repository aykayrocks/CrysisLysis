import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Clock } from 'lucide-react'
import { Link } from 'react-router'
import { api } from '../api/client'
import type {
  AiItem,
  AiResponse,
  EvaluationResponse,
  ExpiringItem,
  ForecastResponse,
  MapFacility,
  MapResponse,
  RecommendationsResponse,
  RecommendationsSummary,
  RiskItem,
  TransferRecommendation,
} from '../api/types'
import { CountUp } from '../components/CountUp'
import { DemoBanner } from '../components/DemoBanner'
import { ForecastView, formatUnits } from '../components/ForecastView'
import { HeroSection } from '../components/HeroSection'
import { HowItWorksDialog } from '../components/HowItWorksDialog'
import { NetworkLegend, NetworkMap } from '../components/NetworkMap'
import { SortableTable, type SortableRow } from '../components/SortableTable'
import { ApproveTransferButton, TransferPlanView } from '../components/TransferPlanView'
import { useSession } from '../context/SessionContext'
import { prefersReducedMotion } from '../utils/prefs'

const EXPIRY_LABELS = ['Expired', '1–14 days', '15–30 days', '31–45 days', '46–60 days']

export default function Overview() {
  const { session, sessionError, demoState, openAuth } = useSession()
  const dashboardRef = useRef<HTMLElement>(null)

  const [summary, setSummary] = useState<RecommendationsSummary | null>(null)
  const [mapData, setMapData] = useState<MapResponse | null>(null)
  const [risks, setRisks] = useState<RiskItem[]>([])
  const [selectedRiskIdx, setSelectedRiskIdx] = useState<number>(0)
  const [forecast, setForecast] = useState<ForecastResponse | null>(null)
  const [loadingForecast, setLoadingForecast] = useState(false)

  const [aiPreview, setAiPreview] = useState<AiItem[]>([])
  const [expiringItems, setExpiringItems] = useState<ExpiringItem[]>([])
  const [transfers, setTransfers] = useState<TransferRecommendation[]>([])
  const [evaluationF1, setEvaluationF1] = useState<string>('…')

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedFacility, setSelectedFacility] = useState<MapFacility | null>(null)
  const [howOpen, setHowOpen] = useState(false)

  const loadOverview = useCallback(async () => {
    if (!session) {
      setSummary(null)
      setMapData(null)
      setRisks([])
      setAiPreview([])
      setExpiringItems([])
      setTransfers([])
      setForecast(null)
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)
    try {
      const [rk, map, ai, ex, tr] = await Promise.all([
        api<RecommendationsResponse<RiskItem>>('GET', '/api/recommendations?section=risks&limit=25'),
        api<MapResponse>('GET', '/api/map'),
        api<AiResponse>('GET', '/api/ai?limit=3'),
        api<RecommendationsResponse<ExpiringItem>>(
          'GET',
          '/api/recommendations?section=expiring&limit=6',
        ),
        api<RecommendationsResponse<TransferRecommendation>>(
          'GET',
          '/api/recommendations?section=transfers&limit=4',
        ),
      ])

      const riskItems = rk.items ?? []
      setSummary(rk.summary)
      setMapData(map)
      setRisks(riskItems)
      setExpiringItems(ex.items ?? [])
      setTransfers(tr.items ?? [])
      setSelectedFacility(null)

      // Pick the largest-stock risk line by default (matching legacy overview)
      const bestIdx = riskItems.reduce(
        (best, item, idx) => (item.qty > (riskItems[best]?.qty ?? -1) ? idx : best),
        0,
      )
      setSelectedRiskIdx(bestIdx)

      // One top AI recommendation per category
      const perCat: AiItem[] = []
      for (const cat of ['stockout', 'transfer', 'procurement', 'expiry'] as const) {
        const found = ai.items.find((it) => it.category === cat)
        if (found) perCat.push(found)
      }
      setAiPreview(perCat)

      // Async evaluation F1
      api<EvaluationResponse>('GET', '/api/evaluation')
        .then((ev) => setEvaluationF1(String(ev.stockout.f1)))
        .catch(() => setEvaluationF1('n/a'))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load overview telemetry.')
    } finally {
      setLoading(false)
    }
  }, [session])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview])

  useEffect(() => {
    const activeRisk = risks[selectedRiskIdx]
    if (!activeRisk || !session) {
      setForecast(null)
      return
    }

    let cancelled = false
    setLoadingForecast(true)
    api<ForecastResponse>(
      'GET',
      `/api/forecast?facility=${activeRisk.facility}&medicine=${activeRisk.medicine}`,
    )
      .then((res) => {
        if (!cancelled) setForecast(res)
      })
      .catch(() => {
        if (!cancelled) setForecast(null)
      })
      .finally(() => {
        if (!cancelled) setLoadingForecast(false)
      })

    return () => {
      cancelled = true
    }
  }, [risks, selectedRiskIdx, session])

  function scrollToDashboard() {
    const el = dashboardRef.current
    if (!el) return
    el.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
    el.focus({ preventScroll: true })
  }

  const effectiveSummary = demoState?.active ? demoState.summary : summary
  const maxBucket = effectiveSummary ? Math.max(1, ...effectiveSummary.expiry_buckets) : 1
  const avoidancePct = effectiveSummary
    ? Math.round(
        (100 * effectiveSummary.procurement_avoided_units) /
          Math.max(
            1,
            effectiveSummary.procurement_avoided_units + effectiveSummary.procurement_units,
          ),
      )
    : 0

  const topTransfer = transfers[0] ?? null

  const expiryRows: SortableRow[] = expiringItems.map((e) => ({
    key: `${e.facility}-${e.medicine}`,
    sortKeys: [e.medicine_name.toLowerCase(), e.facility_name.toLowerCase(), e.qty, e.expiry, e.days_left],
    cells: [
      e.medicine_name,
      e.facility_name,
      <span className="num">{formatUnits(e.qty)}</span>,
      <span className="num">{e.expiry}</span>,
      e.days_left <= 14 ? (
        <span className="badge crit">
          <AlertTriangle size={12} aria-hidden="true" />
          {e.days_left <= 0 ? 'Expired' : `${e.days_left} days`}
        </span>
      ) : (
        <span className="badge warn">
          <Clock size={12} aria-hidden="true" />
          {e.days_left} days
        </span>
      ),
    ],
  }))

  return (
    <>
      <HeroSection
        summary={effectiveSummary}
        mapData={mapData}
        loading={loading}
        sessionError={sessionError}
        error={error}
        onExploreDashboard={scrollToDashboard}
        onOpenHowItWorks={() => setHowOpen(true)}
      />

      <section
        id="overview-dashboard"
        ref={dashboardRef}
        className="dash"
        tabIndex={-1}
        aria-label="Network operational overview"
      >
        <div className="s12">
          <DemoBanner />
        </div>

        {!session && sessionError ? (
          <div className="panel s12">
            <div className="panel-head">
              <h2>Sign in required</h2>
              <span className="badge warn">Session locked</span>
            </div>
            <p className="note" style={{ marginTop: 0 }}>
              {sessionError} Use the sidebar or click below to authenticate with the Python backend.
            </p>
            <div className="hero-cta">
              <button type="button" className="btn sm" onClick={() => openAuth('signin')}>
                Sign In
              </button>
              <Link className="btn ghost sm" to="/diagnostics">
                Open API Diagnostics
              </Link>
            </div>
          </div>
        ) : error ? (
          <div className="panel s12" role="alert">
            <div className="panel-head">
              <h2>Unable to load live overview metrics</h2>
              <span className="badge crit">
                <AlertTriangle size={14} aria-hidden="true" />
                API Error
              </span>
            </div>
            <p className="err-text">{error}</p>
            <p className="note" style={{ marginBottom: 0 }}>
              Verify the Python server is running and inspect <Link to="/diagnostics">API Diagnostics</Link>.
            </p>
          </div>
        ) : loading || !effectiveSummary || !mapData ? (
          <>
            <div className="s3 skel" />
            <div className="s3 skel" />
            <div className="s3 skel" />
            <div className="s3 skel" />
            <div className="s8 skel" style={{ height: '24rem' }} />
            <div className="s4 skel" style={{ height: '24rem' }} />
          </>
        ) : (
          <>
            <div className="stat-bar s12" role="region" aria-label="Network summary metrics">
              <div className="stat-item">
                <span className="kpi-label">Stock lines tracked</span>
                <span className="kpi-value">
                  <CountUp value={effectiveSummary.items_tracked} />
                </span>
                <span className="kpi-sub">
                  across {mapData.facilities.length.toLocaleString('en-US')} facilities
                </span>
              </div>

              <div className="stat-item">
                <span className="kpi-label">Predicted shortages</span>
                <span className="kpi-value crit">
                  <CountUp value={effectiveSummary.at_risk} />
                </span>
                <span className="kpi-sub">
                  {((100 * effectiveSummary.at_risk) / Math.max(1, effectiveSummary.items_tracked)).toFixed(1)}%
                  of tracked lines
                </span>
              </div>

              <div className="stat-item">
                <span className="kpi-label">Approaching expiry</span>
                <span className="kpi-value warn">
                  <CountUp value={effectiveSummary.expiring} />
                </span>
                <span className="kpi-sub">
                  {effectiveSummary.waste_units.toLocaleString('en-US')} units at risk of waste
                </span>
              </div>

              <div className="stat-item">
                <span className="kpi-label">Redistribution opportunities</span>
                <span className="kpi-value">
                  <CountUp value={effectiveSummary.transfers} />
                </span>
                <span className="kpi-sub">
                  {effectiveSummary.units_moved.toLocaleString('en-US')} movable units identified
                </span>
              </div>
            </div>

            {/* Forecast Selector Panel */}
            <section className="panel s8" aria-labelledby="ov-forecast-title">
              <header className="panel-head">
                <h2 id="ov-forecast-title">Predictive stockout forecast</h2>
                <Link to="/predictions" className="btn ghost sm">
                  Open predictions
                </Link>
              </header>

              {risks.length > 0 ? (
                <>
                  <div style={{ marginBottom: '0.9rem' }}>
                    <label htmlFor="ov-forecast-sel">Stock line</label>
                    <select
                      id="ov-forecast-sel"
                      value={selectedRiskIdx}
                      onChange={(e) => setSelectedRiskIdx(Number(e.target.value))}
                    >
                      {risks.map((r, idx) => (
                        <option key={`${r.facility}-${r.medicine}`} value={idx}>
                          {r.medicine_name} at {r.facility_name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {loadingForecast ? (
                    <div className="skel" style={{ height: '18rem' }} />
                  ) : forecast ? (
                    <ForecastView forecast={forecast} />
                  ) : (
                    <p className="infobox">Forecast unavailable for the selected line.</p>
                  )}
                </>
              ) : (
                <p className="infobox">No predicted shortages right now.</p>
              )}
            </section>

            {/* AI Recommendations Preview */}
            <section className="panel s4" aria-labelledby="ov-ai-title">
              <header className="panel-head">
                <h2 id="ov-ai-title">AI recommendations</h2>
              </header>

              {aiPreview.length > 0 ? (
                <ul className="mini-list">
                  {aiPreview.map((it) => (
                    <li key={it.id} className="mini-item">
                      {it.severity === 'critical' ? (
                        <span className="badge crit">
                          <AlertTriangle size={12} aria-hidden="true" />
                          Critical
                        </span>
                      ) : it.severity === 'warning' ? (
                        <span className="badge warn">
                          <Clock size={12} aria-hidden="true" />
                          Warning
                        </span>
                      ) : (
                        <span className="badge ok">
                          <CheckCircle2 size={12} aria-hidden="true" />
                          Action
                        </span>
                      )}
                      <div>
                        <strong>{it.title}</strong>
                        <small>{it.effect}</small>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="infobox">No active recommendations.</p>
              )}

              <div style={{ marginTop: '0.9rem' }}>
                <Link to="/recommendations" className="btn sm">
                  Open prioritized recommendations
                </Link>
              </div>
            </section>

            {/* Facility Network Inspection */}
            <section className="panel s7" aria-labelledby="map-panel-title">
              <header className="panel-head">
                <h2 id="map-panel-title">Facility inventory overview</h2>
                <Link to="/redistribution" className="btn ghost sm">
                  Open redistribution
                </Link>
              </header>

              <NetworkMap
                facilities={mapData.facilities}
                links={mapData.links}
                selectedId={selectedFacility?.id}
                onSelect={setSelectedFacility}
              />
              <NetworkLegend />

              <div className="infobox" role="status" aria-live="polite">
                {selectedFacility ? (
                  <>
                    <b>{selectedFacility.name}</b>
                    <br />
                    {selectedFacility.at_risk.toLocaleString('en-US')} predicted shortages ·{' '}
                    {selectedFacility.surplus_units.toLocaleString('en-US')} surplus units available
                    for transfers.
                  </>
                ) : (
                  'Select a red or green facility node to inspect its live counts.'
                )}
              </div>
            </section>

            {/* Smart Redistribution Plan */}
            <section className="panel s5" aria-labelledby="ov-plan-title">
              <header className="panel-head">
                <h2 id="ov-plan-title">Smart redistribution plan</h2>
              </header>

              {topTransfer ? (
                <div>
                  <TransferPlanView transfer={topTransfer} />
                  <div className="hero-cta" style={{ marginTop: '0.9rem' }}>
                    <ApproveTransferButton
                      transfer={topTransfer}
                      onApproved={() => void loadOverview()}
                    />
                    <Link to="/redistribution" className="btn ghost sm">
                      All transfers
                    </Link>
                  </div>
                </div>
              ) : (
                <p className="infobox">No feasible transfers right now.</p>
              )}
            </section>

            {/* Inventory & Expiry Analysis */}
            <section className="panel s7" aria-labelledby="ov-expiry-title">
              <header className="panel-head">
                <h2 id="ov-expiry-title">Inventory and expiry analysis</h2>
              </header>

              <SortableTable
                caption="Stock approaching expiry"
                headers={['Medicine', 'Facility', 'Stock', 'Earliest expiry', 'Status']}
                rows={expiryRows}
                emptyMessage="No stock approaching expiry."
              />

              <p className="note" style={{ marginBottom: 0, marginTop: '0.75rem' }}>
                <Link to="/expiry">Open expiry watch</Link> or{' '}
                <Link to="/inventory">open full inventory</Link>.
              </p>
            </section>

            {/* Expected Impact & Expiry Horizon */}
            <section className="panel s5" aria-labelledby="impact-panel-title">
              <header className="panel-head">
                <h2 id="impact-panel-title">Expected impact</h2>
                {effectiveSummary.simulated && <span className="tag">Simulated</span>}
              </header>

              <div className="bucket-list" aria-label="Expiry horizon buckets">
                {effectiveSummary.expiry_buckets.map((count, idx) => {
                  const pct = Math.round((100 * count) / maxBucket)
                  const tone = idx === 0 ? 'crit' : idx === 1 ? 'warn' : ''
                  return (
                    <div key={EXPIRY_LABELS[idx] ?? idx} className="bucket-row">
                      <span className="note">{EXPIRY_LABELS[idx] ?? `Bucket ${idx + 1}`}</span>
                      <div className="bucket-track" aria-hidden="true">
                        <div className={`bucket-fill ${tone}`} style={{ width: `${pct}%` }} />
                      </div>
                      <span className="num" style={{ textAlign: 'right' }}>
                        {count.toLocaleString('en-US')}
                      </span>
                    </div>
                  )
                })}
              </div>

              <div className="kv-grid">
                <div className="kv-item">
                  <small>Purchasing avoided</small>
                  <strong>{avoidancePct}%</strong>
                </div>
                <div className="kv-item">
                  <small>Waste identified</small>
                  <strong>{effectiveSummary.waste_units.toLocaleString('en-US')}</strong>
                </div>
                <div className="kv-item">
                  <small>Feasible transfers</small>
                  <strong>{effectiveSummary.transfers.toLocaleString('en-US')}</strong>
                </div>
                <div className="kv-item">
                  <small>Stockout detection F1</small>
                  <strong>{evaluationF1}</strong>
                </div>
              </div>

              <p className="note" style={{ marginBottom: 0, marginTop: '0.85rem' }}>
                Simulated results on synthetic data.{' '}
                <Link to="/reports">Method and exports</Link>
              </p>
            </section>
          </>
        )}
      </section>

      <HowItWorksDialog open={howOpen} onClose={() => setHowOpen(false)} summary={effectiveSummary} />
    </>
  )
}
