import { useRef, useState } from 'react'

export interface LineSeries {
  name: string
  values: number[]
  variant: 'primary' | 'safety'
}

export interface ChartMarker {
  at: number
  text: string
  tone: 'amber' | 'red'
  row?: number
}

function fmtNum(v: number): string {
  return Math.round(v).toLocaleString('en-US')
}

export function ForecastLineChart({
  labels,
  series,
  marks = [],
  ariaLabel,
}: {
  labels: string[]
  series: LineSeries[]
  marks?: ChartMarker[]
  ariaLabel: string
}) {
  const svgRef = useRef<SVGSVGElement>(null)
  const [cursor, setCursor] = useState<number | null>(null)

  const W = 680
  const H = 264
  const L = 48
  const R = 16
  const T = 18
  const B = 32
  const N = labels.length
  const maxVal = Math.max(1, ...series.flatMap((s) => s.values)) * 1.1

  const xAt = (i: number) => L + ((W - L - R) * i) / Math.max(1, N - 1)
  const yAt = (v: number) => T + (H - T - B) * (1 - v / maxVal)

  const stepLabel = Math.max(1, Math.ceil(N / 7))

  function updateFromPointer(clientX: number) {
    const svg = svgRef.current
    if (!svg || N <= 1) return
    const rect = svg.getBoundingClientRect()
    const relX = ((clientX - rect.left) / rect.width) * W
    const idx = Math.round(((relX - L) / (W - L - R)) * (N - 1))
    setCursor(Math.max(0, Math.min(N - 1, idx)))
  }

  return (
    <div className="chart-wrap">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="supply-chart"
        role="img"
        aria-label={`${ariaLabel}. Use the left and right arrow keys to inspect daily values.`}
        tabIndex={0}
        onPointerMove={(e) => updateFromPointer(e.clientX)}
        onPointerLeave={() => setCursor(null)}
        onFocus={() => setCursor((c) => c ?? 0)}
        onBlur={() => setCursor(null)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') {
            e.preventDefault()
            setCursor((c) => Math.min(N - 1, (c ?? -1) + 1))
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault()
            setCursor((c) => Math.max(0, (c ?? N) - 1))
          } else if (e.key === 'Escape') {
            setCursor(null)
          }
        }}
      >
        {[0, 1, 2, 3, 4].map((k) => {
          const y = T + ((H - T - B) * k) / 4
          return (
            <g key={k}>
              <line x1={L} x2={W - R} y1={y} y2={y} className="chart-grid" />
              <text x={L - 8} y={y + 4} className="chart-axis" textAnchor="end">
                {fmtNum(maxVal * (1 - k / 4))}
              </text>
            </g>
          )
        })}

        {labels.map((lbl, i) =>
          i % stepLabel === 0 ? (
            <text key={lbl} x={xAt(i)} y={H - 8} className="chart-axis" textAnchor="middle">
              {lbl}
            </text>
          ) : null,
        )}

        {marks.map((mark) => {
          const x = xAt(Math.max(0, Math.min(N - 1, mark.at)))
          const alignEnd = x > W - 165
          return (
            <g key={`${mark.tone}-${mark.text}`}>
              <line x1={x} x2={x} y1={T} y2={H - B} className={`chart-mark ${mark.tone}`} />
              <text
                x={alignEnd ? x - 5 : x + 5}
                y={T + 12 + (mark.row ?? 0) * 15}
                className={`chart-mark-label ${mark.tone}`}
                textAnchor={alignEnd ? 'end' : 'start'}
              >
                {mark.text}
              </text>
            </g>
          )
        })}

        {series.map((s) => {
          const pts = s.values.map((v, i) => `${xAt(i).toFixed(1)} ${yAt(v).toFixed(1)}`)
          const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p}`).join('')
          const areaD =
            s.variant === 'primary' && pts.length > 1
              ? `${d} L${xAt(pts.length - 1).toFixed(1)} ${(H - B).toFixed(1)} L${xAt(0).toFixed(1)} ${(H - B).toFixed(1)} Z`
              : null
          return (
            <g key={s.name}>
              {areaD && <path d={areaD} fill="rgba(217, 217, 217, 0.045)" />}
              <path d={d} className={`chart-line ${s.variant}`} />
            </g>
          )
        })}

        {cursor !== null && (
          <line
            x1={xAt(cursor)}
            x2={xAt(cursor)}
            y1={T}
            y2={H - B}
            className="chart-cross"
          />
        )}
      </svg>

      {cursor !== null && (
        <div
          className="chart-tip"
          style={{ left: `${Math.min(84, Math.max(12, (100 * xAt(cursor)) / W))}%` }}
        >
          <strong>{labels[cursor]}</strong>
          {series.map((s) => (
            <div key={s.name} className="chart-tip-row">
              <span className={`chart-dot ${s.variant}`} aria-hidden="true" />
              <span>
                {s.name}: <strong className="num">{fmtNum(s.values[cursor] ?? 0)}</strong>
              </span>
            </div>
          ))}
        </div>
      )}

      <details className="chart-table-toggle">
        <summary>View chart data as a table</summary>
        <div className="table-wrap" style={{ marginTop: '0.5rem' }}>
          <table>
            <thead>
              <tr>
                <th scope="col">Day</th>
                {series.map((s) => (
                  <th key={s.name} scope="col">
                    {s.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {labels.map((lbl, i) => (
                <tr key={lbl}>
                  <th scope="row" className="num">
                    {lbl}
                  </th>
                  {series.map((s) => (
                    <td key={s.name} className="num">
                      {fmtNum(s.values[i] ?? 0)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}

export function ConsumptionBarChart({
  labels,
  values,
  ariaLabel,
}: {
  labels: string[]
  values: number[]
  ariaLabel: string
}) {
  const W = 640
  const H = 216
  const L = 42
  const R = 10
  const T = 18
  const B = 34
  const maxVal = Math.max(1, ...values) * 1.15
  const bw = (W - L - R) / Math.max(1, values.length)

  return (
    <div className="chart-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} className="supply-chart bars" role="img" aria-label={ariaLabel}>
        {[0, 1, 2, 3].map((k) => {
          const y = T + ((H - T - B) * k) / 3
          return (
            <g key={k}>
              <line x1={L} x2={W - R} y1={y} y2={y} className="chart-grid" />
              <text x={L - 6} y={y + 4} className="chart-axis" textAnchor="end">
                {fmtNum(maxVal * (1 - k / 3))}
              </text>
            </g>
          )
        })}

        {values.map((v, i) => {
          const h = ((H - T - B) * v) / maxVal
          const x = L + i * bw + bw * 0.16
          const barW = bw * 0.68
          return (
            <g key={labels[i] ?? i}>
              <rect
                x={x}
                y={H - B - h}
                width={barW}
                height={Math.max(1.5, h)}
                rx={3}
                className="chart-bar"
              >
                <title>
                  {labels[i]}: {v.toLocaleString('en-US')}
                </title>
              </rect>
              <text x={x + barW / 2} y={H - B - h - 5} className="chart-bar-val" textAnchor="middle">
                {v.toLocaleString('en-US')}
              </text>
              <text x={x + barW / 2} y={H - 11} className="chart-axis" textAnchor="middle">
                {labels[i]}
              </text>
            </g>
          )
        })}
      </svg>

      <details className="chart-table-toggle">
        <summary>View chart data as a table</summary>
        <div className="table-wrap" style={{ marginTop: '0.5rem' }}>
          <table>
            <thead>
              <tr>
                <th scope="col">Week</th>
                <th scope="col">Units consumed</th>
              </tr>
            </thead>
            <tbody>
              {labels.map((lbl, i) => (
                <tr key={lbl}>
                  <th scope="row" className="num">
                    {lbl}
                  </th>
                  <td className="num">{(values[i] ?? 0).toLocaleString('en-US')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}
