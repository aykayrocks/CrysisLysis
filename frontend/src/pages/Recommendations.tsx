import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Clock, X } from 'lucide-react'
import { Link } from 'react-router'
import { api } from '../api/client'
import type {
  AiCategory,
  AiItem,
  AiResponse,
  ForecastResponse,
  TransferRecommendation,
} from '../api/types'
import { DemoBanner } from '../components/DemoBanner'
import { ForecastView } from '../components/ForecastView'
import { ApproveTransferButton, TransferPlanView } from '../components/TransferPlanView'
import { useSession } from '../context/SessionContext'

type TabKey = 'all' | AiCategory

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'stockout', label: 'Stockout alerts' },
  { key: 'transfer', label: 'Redistribution' },
  { key: 'procurement', label: 'Procurement' },
  { key: 'expiry', label: 'Expiry' },
]

function SeverityBadge({ severity }: { severity: string }) {
  if (severity === 'critical') {
    return (
      <span className="badge crit">
        <AlertTriangle size={13} aria-hidden="true" />
        Critical
      </span>
    )
  }
  if (severity === 'warning') {
    return (
      <span className="badge warn">
        <Clock size={13} aria-hidden="true" />
        Warning
      </span>
    )
  }
  return (
    <span className="badge ok">
      <CheckCircle2 size={13} aria-hidden="true" />
      Recommended
    </span>
  )
}

export default function Recommendations() {
  const { session, sessionError, openAuth, notify } = useSession()

  const [category, setCategory] = useState<TabKey>('all')
  const [data, setData] = useState<AiResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  // Modal state for Review Plan or View Forecast
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [modalTitle, setModalTitle] = useState('')
  const [modalTransfer, setModalTransfer] = useState<TransferRecommendation | null>(null)
  const [modalForecast, setModalForecast] = useState<ForecastResponse | null>(null)

  const loadRecommendations = useCallback(
    async (cat: TabKey) => {
      if (!session) {
        setData(null)
        setLoading(false)
        return
      }

      setLoading(true)
      setError(null)
      try {
        const limit = cat === 'all' ? 5 : 15
        const res = await api<AiResponse>('GET', `/api/ai?category=${cat}&limit=${limit}`)
        setData(res)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load recommendations.')
      } finally {
        setLoading(false)
      }
    },
    [session],
  )

  useEffect(() => {
    void loadRecommendations(category)
  }, [loadRecommendations, category])

  const closeModal = useCallback(() => {
    const dlg = dialogRef.current
    if (dlg?.open) dlg.close()
    setModalTransfer(null)
    setModalForecast(null)
  }, [])

  function openPlanModal(transfer: TransferRecommendation) {
    setModalTitle('Review transfer plan')
    setModalForecast(null)
    setModalTransfer(transfer)
    const dlg = dialogRef.current
    if (dlg && !dlg.open) dlg.showModal()
  }

  async function openForecastModal(item: AiItem) {
    if (item.facility_id == null || item.medicine_id == null) return
    try {
      const f = await api<ForecastResponse>(
        'GET',
        `/api/forecast?facility=${item.facility_id}&medicine=${item.medicine_id}`,
      )
      setModalTitle(`Forecast: ${item.medicine}`)
      setModalTransfer(null)
      setModalForecast(f)
      const dlg = dialogRef.current
      if (dlg && !dlg.open) dlg.showModal()
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load forecast.')
    }
  }

  const counts = data?.counts
  const tabCounts: Partial<Record<TabKey, number>> = counts
    ? {
        stockout: counts.stockout,
        transfer: counts.transfer,
        procurement: counts.procurement,
        expiry: counts.expiry,
      }
    : {}

  return (
    <div className="page">
      <header className="page-head">
        <p className="eyebrow">Decision Support</p>
        <h1>AI Recommendations</h1>
        <p>
          Suggested actions ranked by urgency. Each recommendation is computed from current stock,
          consumption, expiry, and supplier lead times, with supporting evidence. Nothing is executed
          until an authorized person approves it.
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
      ) : (
        <>
          <div className="tabs" role="tablist" aria-label="Recommendation categories">
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                className="tab"
                aria-selected={category === t.key}
                onClick={() => setCategory(t.key)}
              >
                {t.label}
                {t.key === 'all'
                  ? data
                    ? ` (Top ${data.items.length})`
                    : ''
                  : tabCounts[t.key] !== undefined
                    ? ` (${tabCounts[t.key]!.toLocaleString('en-US')})`
                    : ''}
              </button>
            ))}
          </div>

          {error ? (
            <section className="panel" role="alert">
              <p className="err-text">{error}</p>
            </section>
          ) : loading ? (
            <div style={{ display: 'grid', gap: '0.75rem' }}>
              <div className="skel" style={{ height: '7rem' }} />
              <div className="skel" style={{ height: '7rem' }} />
              <div className="skel" style={{ height: '7rem' }} />
            </div>
          ) : !data || data.items.length === 0 ? (
            <p className="infobox">No recommendations in this category.</p>
          ) : (
            <div>
              {data.items.map((item) => {
                const isOpen = Boolean(expanded[item.id])
                return (
                  <article key={item.id} className="rec-card">
                    <div className="rec-head">
                      <SeverityBadge severity={item.severity} />
                      <div className="rec-title-wrap">
                        <h3>{item.title}</h3>
                        <p>{item.issue}</p>
                      </div>
                    </div>

                    {isOpen && (
                      <div className="rec-body">
                        <div>
                          <h4>What the issue is</h4>
                          <p>{item.issue}</p>
                        </div>
                        <div>
                          <h4>Affected</h4>
                          <p>
                            {item.medicine} at {item.facility}
                          </p>
                        </div>
                        <div>
                          <h4>Why this was recommended</h4>
                          <p>{item.why}</p>
                        </div>
                        <div>
                          <h4>Suggested action</h4>
                          <p>{item.action}</p>
                        </div>
                        <div>
                          <h4>Expected effect</h4>
                          <p>{item.effect}</p>
                        </div>
                        <div>
                          <h4>Supporting data</h4>
                          <dl className="kv-dl">
                            {Object.entries(item.data).map(([k, v]) => (
                              <div key={k} className="kv-pair">
                                <dt>{k}</dt>
                                <dd className="num">{String(v)}</dd>
                              </div>
                            ))}
                          </dl>
                        </div>
                      </div>
                    )}

                    <div className="rec-actions">
                      <button
                        type="button"
                        className="btn ghost sm"
                        aria-expanded={isOpen}
                        onClick={() =>
                          setExpanded((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                        }
                      >
                        {isOpen ? 'Hide details' : 'View details'}
                      </button>

                      {item.transfer && (
                        <>
                          <button
                            type="button"
                            className="btn ghost sm"
                            onClick={() => openPlanModal(item.transfer!)}
                          >
                            Review plan
                          </button>
                          <ApproveTransferButton
                            transfer={item.transfer}
                            onApproved={() => void loadRecommendations(category)}
                          />
                        </>
                      )}

                      {item.category === 'stockout' &&
                        item.facility_id != null &&
                        item.medicine_id != null && (
                          <button
                            type="button"
                            className="btn ghost sm"
                            onClick={() => void openForecastModal(item)}
                          >
                            View forecast
                          </button>
                        )}
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </>
      )}

      <dialog
        ref={dialogRef}
        className="cl-dialog wide"
        aria-labelledby="rec-modal-title"
        onCancel={(e) => {
          e.preventDefault()
          closeModal()
        }}
        onClick={(e) => {
          if (e.target === dialogRef.current) closeModal()
        }}
      >
        <div className="dialog-head">
          <h2 id="rec-modal-title">{modalTitle}</h2>
          <button type="button" className="icon-btn" aria-label="Close dialog" onClick={closeModal}>
            <X size={17} aria-hidden="true" />
          </button>
        </div>
        <div className="dialog-body">
          {modalTransfer && (
            <>
              <TransferPlanView transfer={modalTransfer} />
              <div className="hero-cta">
                <ApproveTransferButton
                  transfer={modalTransfer}
                  onApproved={() => {
                    closeModal()
                    void loadRecommendations(category)
                  }}
                />
              </div>
            </>
          )}
          {modalForecast && <ForecastView forecast={modalForecast} />}
        </div>
      </dialog>
    </div>
  )
}
