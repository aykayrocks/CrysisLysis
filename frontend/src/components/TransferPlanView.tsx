import { useState } from 'react'
import { ArrowLeftRight, CheckCircle2, XCircle } from 'lucide-react'
import { api } from '../api/client'
import type { DemoState, Session, TransferRecord, TransferRecommendation } from '../api/types'
import { useSession } from '../context/SessionContext'
import { formatUnits } from './ForecastView'

export function mayApproveTransfer(
  session: Session | null,
  srcFacilityId: number,
): boolean {
  if (!session) return false
  return session.role === 'admin' || (session.role === 'manager' && session.facility_id === srcFacilityId)
}

export function TransferPlanView({ transfer }: { transfer: TransferRecommendation }) {
  const afterSrc = transfer.src_qty - transfer.qty
  const rate = Math.max(0.01, transfer.dst_rate)
  const coverBefore = transfer.dst_qty / rate
  const coverAfter = (transfer.dst_qty + transfer.qty) / rate
  const shelfOnArrival = transfer.src_days_exp - transfer.transit_days

  const checks: Array<{ label: string; pass: boolean }> = [
    {
      label: `Arrives in ${transfer.transit_days} days, before a supplier could (${transfer.dst_lead} days)`,
      pass: transfer.transit_days < transfer.dst_lead,
    },
    {
      label: `${transfer.src_name} keeps ${formatUnits(afterSrc)}, above its safety stock of ${transfer.src_safety.toLocaleString('en-US')}`,
      pass: afterSrc >= transfer.src_safety,
    },
    {
      label: `${shelfOnArrival} days of shelf life remain on arrival (minimum 14)`,
      pass: shelfOnArrival >= 14,
    },
    {
      label: `${transfer.dst_name} needs the stock: ${coverBefore.toFixed(1)} days of cover today`,
      pass: coverBefore < transfer.dst_lead + 7,
    },
  ]

  const allPass = checks.every((c) => c.pass)

  return (
    <div>
      <div className="plan-grid">
        <div className="fbox src">
          <small>Source (surplus)</small>
          <b>{transfer.src_name}</b>
          <span className="num">
            {transfer.src_qty.toLocaleString('en-US')} → {afterSrc.toLocaleString('en-US')} units
          </span>
        </div>

        <div className="plan-arrow">
          <span className="num">{formatUnits(transfer.qty)}</span>
          <ArrowLeftRight size={17} aria-hidden="true" />
          <span className="num">{transfer.km} km</span>
        </div>

        <div className="fbox dst">
          <small>Destination (shortage)</small>
          <b>{transfer.dst_name}</b>
          <span className="num">
            {transfer.dst_qty.toLocaleString('en-US')} →{' '}
            {(transfer.dst_qty + transfer.qty).toLocaleString('en-US')} units
          </span>
        </div>
      </div>

      <dl className="facts-grid">
        <div>
          <dt>Medicine</dt>
          <dd>{transfer.medicine_name}</dd>
        </div>
        <div>
          <dt>Cover after transfer</dt>
          <dd className="num">{coverAfter.toFixed(1)} days</dd>
        </div>
        <div>
          <dt>Source expiry</dt>
          <dd className="num">{transfer.src_expiry}</dd>
        </div>
        <div>
          <dt>Feasibility</dt>
          <dd>
            <span className={`badge ${allPass ? 'ok' : 'crit'}`}>
              {allPass ? <CheckCircle2 size={13} aria-hidden="true" /> : <XCircle size={13} aria-hidden="true" />}
              {allPass ? 'Feasible' : 'Not feasible'}
            </span>
          </dd>
        </div>
      </dl>

      <ul className="checks-list">
        {checks.map((chk) => (
          <li key={chk.label} className={chk.pass ? 'pass' : 'fail'}>
            {chk.pass ? (
              <CheckCircle2 size={16} aria-hidden="true" />
            ) : (
              <XCircle size={16} aria-hidden="true" />
            )}
            <span>{chk.label}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function ApproveTransferButton({
  transfer,
  onApproved,
}: {
  transfer: TransferRecommendation
  onApproved: () => void
}) {
  const { session, setDemoState, notify } = useSession()
  const [busy, setBusy] = useState(false)
  const permitted = mayApproveTransfer(session, transfer.src)

  async function handlePersistentApprove() {
    const confirmed = window.confirm(
      `Approve moving ${formatUnits(transfer.qty)} of ${transfer.medicine_name} from ${transfer.src_name} to ${transfer.dst_name}? Stock counts at both facilities will change.`,
    )
    if (!confirmed) return

    setBusy(true)
    try {
      const existing = await api<TransferRecord[]>('GET', '/api/transfers')
      const match = existing.find(
        (x) =>
          x.src === transfer.src &&
          x.dst === transfer.dst &&
          x.medicine_name === transfer.medicine_name &&
          x.status === 'proposed',
      )
      const id = match
        ? match.id
        : (
            await api<{ id: number }>('POST', '/api/transfers', {
              src: transfer.src,
              dst: transfer.dst,
              medicine: transfer.medicine,
              qty: transfer.qty,
            })
          ).id

      await api('POST', `/api/transfers/${id}/approve`, {})
      notify('Transfer approved and recorded in the audit log. Stock counts updated.')
      onApproved()
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to approve transfer.')
    } finally {
      setBusy(false)
    }
  }

  async function handleDemoSimulate() {
    setBusy(true)
    try {
      const proposed = await api<{ id: number; state: DemoState }>('POST', '/api/demo/transfers', {
        src: transfer.src,
        dst: transfer.dst,
        medicine: transfer.medicine,
        qty: transfer.qty,
      })
      const approved = await api<{ id: number; status: string; state: DemoState }>(
        'POST',
        `/api/demo/transfers/${proposed.id}/approve`,
        {},
      )
      setDemoState(approved.state)
      notify(
        `Simulated transfer approval (${formatUnits(transfer.qty)} of ${transfer.medicine_name}) in your isolated demo session.`,
      )
      onApproved()
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to simulate transfer.')
    } finally {
      setBusy(false)
    }
  }

  if (!session) {
    return (
      <button type="button" className="btn sm" disabled>
        Sign in to approve
      </button>
    )
  }

  if (!permitted) {
    return (
      <button
        type="button"
        className="btn ghost sm"
        disabled={busy}
        title="Read-only account: simulates transfer in your isolated demo session without changing the database."
        onClick={() => void handleDemoSimulate()}
      >
        {busy ? 'Simulating…' : 'Simulate approval (Demo)'}
      </button>
    )
  }

  return (
    <button
      type="button"
      className="btn sm"
      disabled={busy}
      onClick={() => void handlePersistentApprove()}
    >
      {busy ? 'Approving…' : 'Approve transfer'}
    </button>
  )
}
