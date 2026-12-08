import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Clock } from 'lucide-react'
import { Link } from 'react-router'
import { api } from '../api/client'
import type {
  DemoState,
  DemoTransfer,
  MapFacility,
  MapResponse,
  RecommendationsResponse,
  TransferRecord,
  TransferRecommendation,
} from '../api/types'
import { DemoBanner } from '../components/DemoBanner'
import { formatUnits } from '../components/ForecastView'
import { NetworkLegend, NetworkMap } from '../components/NetworkMap'
import { Pager, SortableTable, type SortableRow } from '../components/SortableTable'
import {
  ApproveTransferButton,
  TransferPlanView,
  mayApproveTransfer,
} from '../components/TransferPlanView'
import { useSession } from '../context/SessionContext'

export default function Redistribution() {
  const { session, sessionError, demoState, setDemoState, openAuth, notify } = useSession()
  const proposalRef = useRef<HTMLElement>(null)

  const [mapData, setMapData] = useState<MapResponse | null>(null)
  const [selectedFacility, setSelectedFacility] = useState<MapFacility | null>(null)

  const [transfers, setTransfers] = useState<TransferRecommendation[]>([])
  const [page, setPage] = useState(0)
  const [total, setTotal] = useState(0)
  const [limit, setLimit] = useState(25)

  const [selectedTransfer, setSelectedTransfer] = useState<TransferRecommendation | null>(null)
  const [history, setHistory] = useState<TransferRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [approvingId, setApprovingId] = useState<number | null>(null)

  const loadRecommended = useCallback(
    async (targetPage: number, facilityId?: number) => {
      const path = `/api/recommendations?section=transfers&page=${targetPage}${
        facilityId != null ? `&facility=${facilityId}` : ''
      }`
      const res = await api<RecommendationsResponse<TransferRecommendation>>('GET', path)
      const items = res.items ?? []
      setTransfers(items)
      setPage(res.page ?? targetPage)
      setTotal(res.total ?? items.length)
      setLimit(res.limit ?? 25)
      setSelectedTransfer((curr) => curr ?? items[0] ?? null)
    },
    [],
  )

  const loadAll = useCallback(async () => {
    if (!session) {
      setMapData(null)
      setTransfers([])
      setHistory([])
      setSelectedTransfer(null)
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)
    try {
      const [map, hist] = await Promise.all([
        api<MapResponse>('GET', '/api/map'),
        api<TransferRecord[]>('GET', '/api/transfers'),
      ])
      setMapData(map)
      setHistory(hist)
      await loadRecommended(0, selectedFacility?.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load redistribution data.')
    } finally {
      setLoading(false)
    }
  }, [session, loadRecommended, selectedFacility?.id])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  function handleSelectFacility(facility: MapFacility | null) {
    setSelectedFacility(facility)
    setSelectedTransfer(null)
    void loadRecommended(0, facility?.id)
  }

  function handleReviewTransfer(t: TransferRecommendation) {
    setSelectedTransfer(t)
    proposalRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }

  async function handleDemoPropose(t: TransferRecommendation) {
    try {
      const res = await api<{ id: number; state: DemoState }>('POST', '/api/demo/transfers', {
        src: t.src,
        dst: t.dst,
        medicine: t.medicine,
        qty: t.qty,
      })
      setDemoState(res.state)
      notify(`Created simulated proposal #${res.id} in your isolated demo session.`)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to create simulated proposal.')
    }
  }

  async function handleDemoApprove(dt: DemoTransfer) {
    try {
      const res = await api<{ id: number; status: string; state: DemoState }>(
        'POST',
        `/api/demo/transfers/${dt.id}/approve`,
        {},
      )
      setDemoState(res.state)
      notify(`Simulated approval for demo proposal #${dt.id}.`)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to simulate approval.')
    }
  }

  async function handleApproveExisting(record: TransferRecord) {
    const confirmed = window.confirm(
      `Approve moving ${formatUnits(record.qty)} of ${record.medicine_name} from ${record.src_name} to ${record.dst_name}?`,
    )
    if (!confirmed) return

    setApprovingId(record.id)
    try {
      await api('POST', `/api/transfers/${record.id}/approve`, {})
      notify('Transfer approved. Stock counts updated.')
      await loadAll()
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to approve transfer.')
    } finally {
      setApprovingId(null)
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, limit)))

  const transferRows: SortableRow[] = transfers.map((t) => ({
    key: `${t.src}-${t.dst}-${t.medicine}`,
    sortKeys: [t.src_name.toLowerCase(), t.dst_name.toLowerCase(), t.medicine_name.toLowerCase(), t.qty, t.transit_days, t.src_expiry],
    cells: [
      t.src_name,
      t.dst_name,
      t.medicine_name,
      <span className="num">{t.qty.toLocaleString('en-US')}</span>,
      <span className="num">{t.transit_days}</span>,
      <span className="num">{t.src_expiry}</span>,
      <button
        type="button"
        className="btn ghost sm"
        onClick={() => handleReviewTransfer(t)}
      >
        Review
      </button>,
    ],
  }))

  const approvalRows: SortableRow[] = history.map((x) => ({
    key: x.id,
    sortKeys: [x.id, x.src_name.toLowerCase(), x.dst_name.toLowerCase(), x.medicine_name.toLowerCase(), x.qty, x.status],
    cells: [
      <span className="num">{x.id}</span>,
      x.src_name,
      x.dst_name,
      x.medicine_name,
      <span className="num">{x.qty.toLocaleString('en-US')}</span>,
      x.status === 'executed' ? (
        <span className="badge ok">
          <CheckCircle2 size={13} aria-hidden="true" />
          Executed
        </span>
      ) : (
        <span className="badge warn">
          <Clock size={13} aria-hidden="true" />
          Awaiting approval
        </span>
      ),
      x.status === 'proposed' && mayApproveTransfer(session, x.src) ? (
        <button
          type="button"
          className="btn sm"
          disabled={approvingId === x.id}
          onClick={() => void handleApproveExisting(x)}
        >
          {approvingId === x.id ? 'Approving…' : 'Approve'}
        </button>
      ) : null,
    ],
  }))

  const demoRows: SortableRow[] = (demoState?.transfers ?? []).map((dt) => ({
    key: `demo-${dt.id}`,
    sortKeys: [dt.id, dt.src_name.toLowerCase(), dt.dst_name.toLowerCase(), dt.medicine_name.toLowerCase(), dt.qty, dt.status],
    cells: [
      <span className="num">D-{dt.id}</span>,
      dt.src_name,
      dt.dst_name,
      dt.medicine_name,
      <span className="num">{dt.qty.toLocaleString('en-US')}</span>,
      dt.status === 'executed' ? (
        <span className="badge ok">
          <CheckCircle2 size={13} aria-hidden="true" />
          Sim. Executed
        </span>
      ) : (
        <span className="badge info">
          <Clock size={13} aria-hidden="true" />
          Sim. Proposed
        </span>
      ),
      dt.status === 'proposed' ? (
        <button
          type="button"
          className="btn ghost sm"
          onClick={() => void handleDemoApprove(dt)}
        >
          Simulate approve
        </button>
      ) : null,
    ],
  }))

  return (
    <div className="page">
      <header className="page-head">
        <p className="eyebrow">Inter-Facility Supply Balancing</p>
        <h1>Redistribution</h1>
        <p>
          Match facilities facing predicted stockouts with facilities holding surplus stock, and
          verify transit time, shelf life, and safety stock before human approval.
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
          <div className="panel-head">
            <h2>Unable to load redistribution data</h2>
            <span className="badge crit">
              <AlertTriangle size={14} aria-hidden="true" />
              API Error
            </span>
          </div>
          <p className="err-text">{error}</p>
        </section>
      ) : loading || !mapData ? (
        <div className="dash" style={{ padding: 0 }}>
          <div className="s7 skel" style={{ height: '24rem' }} />
          <div className="s5 skel" style={{ height: '24rem' }} />
          <div className="s12 skel" style={{ height: '16rem' }} />
        </div>
      ) : (
        <div className="dash" style={{ padding: 0 }}>
          <section className="panel s7" aria-labelledby="redist-map-title">
            <header className="panel-head">
              <h2 id="redist-map-title">Facility network</h2>
            </header>

            <NetworkMap
              facilities={mapData.facilities}
              links={mapData.links}
              selectedId={selectedFacility?.id}
              onSelect={handleSelectFacility}
            />
            <NetworkLegend />

            <div className="infobox" role="status" aria-live="polite">
              {selectedFacility ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.6rem' }}>
                  <span>
                    <b>{selectedFacility.name}</b> has{' '}
                    {selectedFacility.at_risk.toLocaleString('en-US')} predicted shortages and{' '}
                    {formatUnits(selectedFacility.surplus_units)} of surplus.
                  </span>
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => handleSelectFacility(null)}
                  >
                    Show all
                  </button>
                </div>
              ) : (
                'Select a facility on the map to filter its transfer opportunities.'
              )}
            </div>
          </section>

          <section ref={proposalRef} className="panel s5" aria-labelledby="redist-proposal-title">
            <header className="panel-head">
              <h2 id="redist-proposal-title">Transfer proposal</h2>
            </header>

            {selectedTransfer ? (
              <div>
                <TransferPlanView transfer={selectedTransfer} />
                <div className="hero-cta" style={{ marginTop: '1rem' }}>
                  <ApproveTransferButton
                    transfer={selectedTransfer}
                    onApproved={() => void loadAll()}
                  />
                  {!mayApproveTransfer(session, selectedTransfer.src) && (
                    <button
                      type="button"
                      className="btn ghost sm"
                      onClick={() => void handleDemoPropose(selectedTransfer)}
                    >
                      Propose in Demo
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <p className="infobox">No transfer opportunities match this selection.</p>
            )}
          </section>

          <section className="panel s12" aria-labelledby="redist-rec-title">
            <header className="panel-head">
              <h2 id="redist-rec-title">Recommended transfers</h2>
              <span className="badge muted num">
                {total.toLocaleString('en-US')} total
              </span>
            </header>

            <SortableTable
              caption="Recommended transfers"
              headers={['From', 'To', 'Medicine', 'Units', 'Transit (days)', 'Source expiry', '']}
              rows={transferRows}
            />

            <Pager
              page={page}
              totalPages={totalPages}
              onPageChange={(next) => void loadRecommended(next, selectedFacility?.id)}
            />
          </section>

          <section className="panel s12" aria-labelledby="redist-approval-title">
            <header className="panel-head">
              <h2 id="redist-approval-title">Approval workflow</h2>
              <span className="badge muted num">
                {history.length.toLocaleString('en-US')} recorded
              </span>
            </header>

            <SortableTable
              caption="Transfer proposals and approvals"
              headers={['No.', 'From', 'To', 'Medicine', 'Units', 'Status', '']}
              rows={approvalRows}
              emptyMessage="No transfers have been proposed or executed yet."
            />
          </section>

          {demoRows.length > 0 && (
            <section className="panel s12" aria-labelledby="redist-demo-title">
              <header className="panel-head">
                <h2 id="redist-demo-title">Simulated demo workflow (Isolated)</h2>
                <span className="badge info num">{demoRows.length} simulated</span>
              </header>
              <SortableTable
                caption="Simulated demo transfers"
                headers={['No.', 'From', 'To', 'Medicine', 'Units', 'Status', '']}
                rows={demoRows}
              />
            </section>
          )}
        </div>
      )}
    </div>
  )
}
