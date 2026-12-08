import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { AlertTriangle, Search } from 'lucide-react'
import { Link } from 'react-router'
import { api } from '../api/client'
import type { ForecastResponse, RecommendationsResponse, RiskItem } from '../api/types'
import { DemoBanner } from '../components/DemoBanner'
import { ForecastView, RiskStatusBadge } from '../components/ForecastView'
import { Pager } from '../components/SortableTable'
import { ConsumptionBarChart } from '../components/SupplyCharts'
import { useSession } from '../context/SessionContext'

type RiskFilter = 'all' | 'critical' | 'risk'
type SortOption = 'cover' | 'lead' | 'qty'

export default function Predictions() {
  const { session, sessionError, openAuth } = useSession()

  const [queryInput, setQueryInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [riskFilter, setRiskFilter] = useState<RiskFilter>('all')
  const [sortBy, setSortBy] = useState<SortOption>('cover')
  const [page, setPage] = useState(0)
  const [total, setTotal] = useState(0)
  const [limit, setLimit] = useState(25)
  const [items, setItems] = useState<RiskItem[]>([])
  const [loadingList, setLoadingList] = useState(true)
  const [listError, setListError] = useState<string | null>(null)

  const [selected, setSelected] = useState<RiskItem | null>(null)
  const [forecast, setForecast] = useState<ForecastResponse | null>(null)
  const [loadingForecast, setLoadingForecast] = useState(false)
  const [forecastError, setForecastError] = useState<string | null>(null)

  const loadPage = useCallback(
    async (targetPage: number, q: string) => {
      if (!session) {
        setItems([])
        setLoadingList(false)
        return
      }

      setLoadingList(true)
      setListError(null)
      try {
        const res = await api<RecommendationsResponse<RiskItem>>(
          'GET',
          `/api/recommendations?section=risks&page=${targetPage}&q=${encodeURIComponent(q)}`,
        )
        const nextItems = res.items ?? []
        setItems(nextItems)
        setPage(res.page ?? targetPage)
        setTotal(res.total ?? nextItems.length)
        setLimit(res.limit ?? 25)
        setSelected(nextItems[0] ?? null)
      } catch (err) {
        setListError(err instanceof Error ? err.message : 'Unable to load predictions.')
        setItems([])
        setSelected(null)
      } finally {
        setLoadingList(false)
      }
    },
    [session],
  )

  useEffect(() => {
    void loadPage(0, searchQuery)
  }, [loadPage, searchQuery])

  useEffect(() => {
    if (!selected || !session) {
      setForecast(null)
      setForecastError(null)
      return
    }

    let cancelled = false
    setLoadingForecast(true)
    setForecastError(null)

    api<ForecastResponse>(
      'GET',
      `/api/forecast?facility=${selected.facility}&medicine=${selected.medicine}`,
    )
      .then((res) => {
        if (!cancelled) setForecast(res)
      })
      .catch((err) => {
        if (!cancelled) {
          setForecast(null)
          setForecastError(err instanceof Error ? err.message : 'Unable to load forecast.')
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingForecast(false)
      })

    return () => {
      cancelled = true
    }
  }, [selected, session])

  const filteredItems = useMemo(() => {
    const filtered = items.filter((r) => {
      if (riskFilter === 'critical') return r.cover_days < r.lead_days
      if (riskFilter === 'risk') return r.cover_days >= r.lead_days
      return true
    })

    return [...filtered].sort((a, b) => {
      if (sortBy === 'lead') return b.lead_days - a.lead_days
      if (sortBy === 'qty') return a.qty - b.qty
      return a.cover_days - b.cover_days
    })
  }, [items, riskFilter, sortBy])

  function handleSearch(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSearchQuery(queryInput.trim())
  }

  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, limit)))
  const maxMeter = forecast && selected ? Math.max(forecast.lead_days + 7, selected.cover_days, 1) : 1

  return (
    <div className="page">
      <header className="page-head">
        <p className="eyebrow">Stockout Forecasting</p>
        <h1>Predictions</h1>
        <p>
          Projected stock for every line predicted to run short. Select a stock line to inspect its
          30-day forecast, supplier lead-time comparison, 12-week consumption trend, and reason it
          was flagged.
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
          <form className="filters-bar" onSubmit={handleSearch}>
            <div className="filter-field">
              <label htmlFor="pred-q">Medicine or facility</label>
              <input
                id="pred-q"
                name="q"
                type="search"
                maxLength={40}
                placeholder="Search medicine or facility…"
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
              />
            </div>

            <div className="filter-field">
              <label htmlFor="pred-risk">Risk</label>
              <select
                id="pred-risk"
                value={riskFilter}
                onChange={(e) => setRiskFilter(e.target.value as RiskFilter)}
              >
                <option value="all">All</option>
                <option value="critical">Critical</option>
                <option value="risk">At risk</option>
              </select>
            </div>

            <div className="filter-field">
              <label htmlFor="pred-sort">Sort by</label>
              <select
                id="pred-sort"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
              >
                <option value="cover">Soonest stockout</option>
                <option value="lead">Longest lead time</option>
                <option value="qty">Lowest stock</option>
              </select>
            </div>

            <button type="submit" className="btn">
              <Search size={16} aria-hidden="true" />
              Search
            </button>
          </form>

          {listError ? (
            <section className="panel" role="alert">
              <div className="panel-head">
                <h2>Unable to load predictions</h2>
                <span className="badge crit">
                  <AlertTriangle size={14} aria-hidden="true" />
                  API Error
                </span>
              </div>
              <p className="err-text">{listError}</p>
            </section>
          ) : (
            <div className="split-layout">
              <div>
                {loadingList ? (
                  <div className="skel" style={{ height: '28rem' }} />
                ) : (
                  <>
                    <div className="picklist" role="list" aria-label="Predicted stockout lines">
                      {filteredItems.length === 0 ? (
                        <p className="infobox">No stock lines match these filters.</p>
                      ) : (
                        filteredItems.map((item) => {
                          const isSelected =
                            selected?.facility === item.facility &&
                            selected?.medicine === item.medicine
                          return (
                            <button
                              key={`${item.facility}-${item.medicine}`}
                              type="button"
                              className="pick-item"
                              aria-pressed={isSelected}
                              onClick={() => setSelected(item)}
                            >
                              <span className="pick-meta">
                                <strong>{item.medicine_name}</strong>
                                <small>{item.facility_name}</small>
                              </span>
                              <RiskStatusBadge cover={item.cover_days} lead={item.lead_days} />
                            </button>
                          )
                        })
                      )}
                    </div>

                    <Pager
                      page={page}
                      totalPages={totalPages}
                      label={`Page ${page + 1} of ${totalPages}, ${total.toLocaleString('en-US')} shortages`}
                      onPageChange={(next) => void loadPage(next, searchQuery)}
                    />
                  </>
                )}
              </div>

              <div>
                {loadingForecast ? (
                  <div className="skel" style={{ height: '32rem' }} />
                ) : forecastError ? (
                  <section className="panel" role="alert">
                    <p className="err-text">{forecastError}</p>
                  </section>
                ) : selected && forecast ? (
                  <section className="panel" aria-labelledby="pred-detail-title">
                    <header className="panel-head">
                      <h2 id="pred-detail-title">
                        {selected.medicine_name} at {selected.facility_name}
                      </h2>
                      <RiskStatusBadge cover={selected.cover_days} lead={selected.lead_days} />
                    </header>

      <DemoBanner />

                    <ForecastView forecast={forecast} />

                    <div className="detail-section">
                      <h3>Cover compared with supplier lead time</h3>
                      <div className="meter-group">
                        <label>Days of cover: {selected.cover_days} days</label>
                        <div
                          className={`meter${selected.cover_days < selected.lead_days ? ' red' : ''}`}
                        >
                          <i
                            style={{
                              width: `${Math.min(100, (100 * selected.cover_days) / maxMeter)}%`,
                            }}
                          />
                        </div>
                      </div>
                      <div className="meter-group">
                        <label>Supplier lead time: {selected.lead_days} days</label>
                        <div className="meter">
                          <i style={{ width: `${(100 * selected.lead_days) / maxMeter}%` }} />
                        </div>
                      </div>
                    </div>

                    <div className="detail-section">
                      <h3>Weekly consumption, last 12 weeks</h3>
                      <ConsumptionBarChart
                        labels={forecast.history.map((_, idx) => `W${idx - 11}`)}
                        values={forecast.history}
                        ariaLabel="Weekly consumption for the last 12 weeks"
                      />
                    </div>

                    <div className="detail-section">
                      <p style={{ margin: '0 0 0.5rem' }}>
                        <strong>Why: </strong>
                        {selected.explanation}
                      </p>
                      <p style={{ margin: '0 0 0.75rem' }}>
                        <strong>Suggested: </strong>
                        {selected.action}
                      </p>
                      <details className="method-disclosure">
                        <summary>How predictions are made</summary>
                        <p>
                          Daily use is the mean of the last 8 weeks of consumption. Projected stock
                          falls by that rate each day. A shortage is flagged when days of cover is
                          below the supplier lead time plus 7 days, and critical when it is below
                          the lead time alone. The forecast does not model seasonality.
                        </p>
                      </details>
                    </div>
                  </section>
                ) : (
                  <p className="infobox">Nothing to forecast for this search.</p>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
