import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { AlertTriangle, CheckCircle2, Clock, Search } from 'lucide-react'
import { Link } from 'react-router'
import { api } from '../api/client'
import type { DemoState, InventoryItem, InventoryResponse } from '../api/types'
import { DemoBanner } from '../components/DemoBanner'
import { Pager, SortableTable, type SortableRow } from '../components/SortableTable'
import { useSession } from '../context/SessionContext'

function InventoryStatusBadge({ item, qty }: { item: InventoryItem; qty: number }) {
  const cover = item.rate > 0 ? qty / item.rate : 999
  const daysExp = (new Date(item.expiry).getTime() - Date.now()) / 86400000
  if (daysExp < 60) {
    return (
      <span className="badge warn">
        <Clock size={12} aria-hidden="true" />
        Expiring
      </span>
    )
  }
  if (cover < 14) {
    return (
      <span className="badge crit">
        <AlertTriangle size={12} aria-hidden="true" />
        Low
      </span>
    )
  }
  return (
    <span className="badge ok">
      <CheckCircle2 size={12} aria-hidden="true" />
      Adequate
    </span>
  )
}

export default function Inventory() {
  const { session, sessionError, demoState, setDemoState, openAuth, notify } = useSession()

  const [queryInput, setQueryInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [page, setPage] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [items, setItems] = useState<InventoryItem[]>([])
  const [drafts, setDrafts] = useState<Record<number, string>>({})
  const [savingId, setSavingId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const canPersistentEdit = Boolean(session && ['admin', 'manager'].includes(session.role))
  const isGuestOrReadOnly = Boolean(session && !canPersistentEdit)

  const loadPage = useCallback(
    async (targetPage: number, q: string) => {
      if (!session) {
        setItems([])
        setLoading(false)
        return
      }

      setLoading(true)
      setError(null)
      try {
        const res = await api<InventoryResponse>(
          'GET',
          `/api/inventory?page=${targetPage}&q=${encodeURIComponent(q)}`,
        )
        setItems(res.items)
        setPage(res.page)
        setHasMore(res.has_more)
        const nextDrafts: Record<number, string> = {}
        for (const it of res.items) {
          const ov = demoState?.inv_overrides[String(it.id)]
          nextDrafts[it.id] = String(ov ?? it.qty)
        }
        setDrafts(nextDrafts)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load inventory.')
      } finally {
        setLoading(false)
      }
    },
    [session, demoState?.inv_overrides],
  )

  useEffect(() => {
    void loadPage(0, searchQuery)
  }, [loadPage, searchQuery])

  function handleSearch(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSearchQuery(queryInput.trim())
  }

  async function handlePersistentSave(item: InventoryItem) {
    const qty = Number(drafts[item.id] ?? item.qty)
    setSavingId(item.id)
    try {
      await api<{ id: number; qty: number }>('PATCH', `/api/inventory/${item.id}`, { qty })
      notify('Quantity saved and logged. Predictions will refresh.')
      await loadPage(page, searchQuery)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save quantity.')
    } finally {
      setSavingId(null)
    }
  }

  async function handleDemoSimulate(item: InventoryItem) {
    const qty = Number(drafts[item.id] ?? item.qty)
    setSavingId(item.id)
    try {
      const next = await api<DemoState>('POST', `/api/demo/inventory/${item.id}`, { qty })
      setDemoState(next)
      notify(
        `Simulated ${item.medicine_name} at ${item.facility_name} = ${qty.toLocaleString('en-US')} units (isolated to your demo session).`,
      )
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to simulate quantity.')
    } finally {
      setSavingId(null)
    }
  }

  const rows: SortableRow[] = items.map((item) => {
    const simQty = demoState?.inv_overrides[String(item.id)]
    const effectiveQty = simQty ?? item.qty
    const isSimulated = simQty !== undefined

    return {
      key: item.id,
      sortKeys: [
        item.facility_name.toLowerCase(),
        item.medicine_name.toLowerCase(),
        effectiveQty,
        item.rate,
        item.expiry,
        0,
        0,
      ],
      cells: [
        item.facility_name,
        item.medicine_name,
        <span className="num">
          {effectiveQty.toLocaleString('en-US')}
          {isSimulated && (
            <span className="badge info" style={{ marginLeft: '0.45rem' }}>
              Sim
            </span>
          )}
        </span>,
        <span className="num">{item.rate.toFixed(1)}</span>,
        <span className="num">{item.expiry}</span>,
        <InventoryStatusBadge item={item} qty={effectiveQty} />,
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
          <input
            type="number"
            min={0}
            max={1000000}
            step={1}
            value={drafts[item.id] ?? String(effectiveQty)}
            aria-label={
              canPersistentEdit
                ? `New quantity for ${item.medicine_name} at ${item.facility_name}`
                : `Simulated quantity for ${item.medicine_name} at ${item.facility_name}`
            }
            style={{ width: '6.5rem', minHeight: '36px' }}
            onChange={(e) =>
              setDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
            }
          />
          <button
            type="button"
            className={`btn sm${isGuestOrReadOnly ? ' ghost' : ''}`}
            disabled={savingId === item.id}
            onClick={() =>
              canPersistentEdit
                ? void handlePersistentSave(item)
                : void handleDemoSimulate(item)
            }
          >
            {savingId === item.id
              ? 'Saving…'
              : canPersistentEdit
                ? 'Save'
                : 'Simulate'}
          </button>
        </div>,
      ],
    }
  })

  return (
    <div className="page">
      <header className="page-head">
        <p className="eyebrow">Facility Stock Ledger</p>
        <h1>Inventory</h1>
        <p>
          Search stock across facilities by medicine name.{' '}
          {canPersistentEdit
            ? 'You can correct stock counts; every persistent change is audited in the database.'
            : 'Guests and read-only researchers can simulate quantity changes in an isolated session sandbox without modifying the database.'}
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
            <div className="filter-field" style={{ maxWidth: '24rem' }}>
              <label htmlFor="inv-q">Medicine name</label>
              <input
                id="inv-q"
                name="q"
                type="search"
                maxLength={40}
                placeholder="Filter by medicine name…"
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
              />
            </div>
            <button type="submit" className="btn">
              <Search size={16} aria-hidden="true" />
              Search
            </button>
          </form>

          {error ? (
            <section className="panel" role="alert">
              <p className="err-text">{error}</p>
            </section>
          ) : loading ? (
            <div className="skel" style={{ height: '28rem' }} />
          ) : (
            <section className="panel">
              <SortableTable
                caption="Facility inventory"
                headers={[
                  'Facility',
                  'Medicine',
                  'Quantity',
                  'Daily use',
                  'Expiry',
                  'Status',
                  canPersistentEdit ? 'Correct quantity' : 'Simulate quantity',
                ]}
                rows={rows}
              />

              <Pager
                page={page}
                totalPages={hasMore ? page + 2 : page + 1}
                label={`Page ${page + 1}`}
                onPageChange={(next) => void loadPage(next, searchQuery)}
              />
            </section>
          )}
        </>
      )}
    </div>
  )
}
