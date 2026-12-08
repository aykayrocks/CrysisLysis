import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import type { RecommendationsSummary } from '../api/types'

interface HowItWorksDialogProps {
  open: boolean
  onClose: () => void
  summary: RecommendationsSummary | null
}

function fmt(n: number): string {
  return n.toLocaleString('en-US')
}

export function HowItWorksDialog({ open, onClose, summary }: HowItWorksDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dlg = dialogRef.current
    if (!dlg) return
    if (open && !dlg.open) {
      dlg.showModal()
    } else if (!open && dlg.open) {
      dlg.close()
    }
  }, [open])

  const steps = [
    {
      title: 'Predict demand & stockout horizon',
      detail: summary
        ? `${fmt(summary.at_risk)} stock lines across the network are projected to deplete before a standard supplier delivery could arrive.`
        : 'Forecasts daily consumption and supplier lead times across tracked facility stock lines.',
    },
    {
      title: 'Uncover transferable surplus',
      detail: summary
        ? `${fmt(summary.transfers)} redistribution routes are matched to facilities holding stock safely above their reserve threshold.`
        : 'Identifies facilities holding excess inventory above safety stock and local burn.',
    },
    {
      title: 'Verify clinical & logistics constraints',
      detail:
        'Every candidate transfer must arrive faster than supplier replenishment, preserve at least 14 days of shelf life on arrival, and keep the source above safety stock.',
    },
    {
      title: 'Balance redistribution & procurement',
      detail: summary
        ? `${fmt(summary.units_moved)} units can be reallocated internally, leaving ${fmt(summary.procurement_units)} units for net external procurement.`
        : 'Calculates net external purchase orders only after accounting for feasible inbound transfers.',
    },
    {
      title: 'Human-in-the-loop approval',
      detail:
        'Authorized facility managers or administrators inspect and approve every transfer. CrysisLysis never moves stock autonomously.',
    },
  ]

  return (
    <dialog
      ref={dialogRef}
      className="cl-dialog wide"
      aria-labelledby="how-dialog-title"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose()
      }}
    >
      <div className="dialog-head">
        <h2 id="how-dialog-title">How CrysisLysis works</h2>
        <button type="button" className="icon-btn" aria-label="Close dialog" onClick={onClose}>
          <X size={17} aria-hidden="true" />
        </button>
      </div>
      <div className="dialog-body">
        <ol className="steps-list">
          {steps.map((step, index) => (
            <li key={step.title}>
              <span className="step-num num">0{index + 1}</span>
              <div>
                <strong>{step.title}</strong>
                <p>{step.detail}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </dialog>
  )
}
