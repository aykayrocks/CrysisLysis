import { AlertTriangle, CheckCircle2, Clock } from 'lucide-react'
import type { ForecastResponse } from '../api/types'
import { ForecastLineChart, type ChartMarker } from './SupplyCharts'

export function dateInDays(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() + Math.floor(days))
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function formatUnits(qty: number): string {
  return `${qty.toLocaleString('en-US')} ${qty === 1 ? 'unit' : 'units'}`
}

export function RiskStatusBadge({ cover, lead }: { cover: number | null; lead: number }) {
  if (cover === null || cover >= lead + 7) {
    return (
      <span className="badge ok">
        <CheckCircle2 size={13} aria-hidden="true" />
        Healthy
      </span>
    )
  }
  if (cover < lead) {
    return (
      <span className="badge crit">
        <AlertTriangle size={13} aria-hidden="true" />
        Critical
      </span>
    )
  }
  return (
    <span className="badge warn">
      <Clock size={13} aria-hidden="true" />
      At risk
    </span>
  )
}

export function ForecastView({ forecast }: { forecast: ForecastResponse }) {
  const days = Array.from({ length: forecast.projected.length }, (_, i) => i)
  const labels = days.map((d) => `+${d}d`)
  const marks: ChartMarker[] = [
    {
      at: Math.min(30, forecast.lead_days),
      text: `Supplier delivery (${forecast.lead_days}d)`,
      tone: 'amber',
    },
  ]

  if (forecast.cover !== null && forecast.cover <= 30) {
    marks.push({
      at: Math.round(forecast.cover),
      text: `Stockout ${dateInDays(forecast.cover)}`,
      tone: 'red',
      row: 1,
    })
  }

  return (
    <div>
      <ForecastLineChart
        labels={labels}
        series={[
          { name: 'Projected stock', values: forecast.projected, variant: 'primary' },
          { name: 'Safety stock', values: days.map(() => forecast.safety), variant: 'safety' },
        ]}
        marks={marks}
        ariaLabel={`Projected stock of ${forecast.medicine_name} at ${forecast.facility_name} over 30 days`}
      />

      <dl className="facts-grid">
        <div>
          <dt>Current stock</dt>
          <dd className="num">{formatUnits(forecast.qty)}</dd>
        </div>
        <div>
          <dt>Projected use</dt>
          <dd className="num">{forecast.rate} / day</dd>
        </div>
        <div>
          <dt>Predicted stockout</dt>
          <dd className="num">
            {forecast.cover === null
              ? 'None expected'
              : forecast.cover > 30
                ? 'After 30 days'
                : dateInDays(forecast.cover)}
          </dd>
        </div>
        <div>
          <dt>Supplier lead time</dt>
          <dd className="num">{forecast.lead_days} days</dd>
        </div>
        <div>
          <dt>Risk</dt>
          <dd>
            <RiskStatusBadge cover={forecast.cover} lead={forecast.lead_days} />
          </dd>
        </div>
      </dl>
    </div>
  )
}
