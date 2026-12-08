import { RotateCcw, Sparkles } from 'lucide-react'
import { useSession } from '../context/SessionContext'

export function DemoBanner() {
  const { session, demoState, resetDemo } = useSession()

  if (!demoState?.active && !session?.visitor) return null

  const overrideCount = Object.keys(demoState?.inv_overrides ?? {}).length
  const transferCount = demoState?.transfers.length ?? 0
  const procCount = Object.keys(demoState?.procurement ?? {}).length

  if (!demoState?.active) return null

  return (
    <div className="demo-banner" role="status" aria-live="polite">
      <div className="demo-banner-text">
        <Sparkles size={16} color="var(--primary)" aria-hidden="true" />
        <span>
          <strong>Isolated Demo Sandbox Active</strong> —{' '}
          {overrideCount} simulated stock edit{overrideCount === 1 ? '' : 's'},{' '}
          {transferCount} simulated transfer{transferCount === 1 ? '' : 's'},{' '}
          {procCount} procurement decision{procCount === 1 ? '' : 's'}. Persistent database records
          are untouched.
        </span>
      </div>
      <button type="button" className="btn ghost sm" onClick={() => void resetDemo()}>
        <RotateCcw size={14} aria-hidden="true" />
        Reset demo
      </button>
    </div>
  )
}
