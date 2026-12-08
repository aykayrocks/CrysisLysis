import { useMemo } from 'react'
import type { MapFacility, MapLink } from '../api/types'

interface NetworkMapProps {
  facilities: MapFacility[]
  links: MapLink[]
  selectedId?: number | null
  onSelect?: (facility: MapFacility) => void
  decorative?: boolean
}

export function NetworkMap({
  facilities,
  links,
  selectedId,
  onSelect,
  decorative = false,
}: NetworkMapProps) {
  const layout = useMemo(() => {
    const W = 680
    const H = 410
    const P = 22
    if (facilities.length === 0) {
      return { W, H, positions: new Map<number, [number, number]>(), ordered: [] as MapFacility[] }
    }

    const xs = facilities.map((f) => f.x)
    const ys = facilities.map((f) => f.y)
    const x0 = Math.min(...xs)
    const x1 = Math.max(...xs)
    const y0 = Math.min(...ys)
    const y1 = Math.max(...ys)

    const positions = new Map<number, [number, number]>()
    for (const f of facilities) {
      const px = P + ((W - 2 * P) * (f.x - x0)) / (x1 - x0 || 1)
      const py = P + ((H - 2 * P) * (f.y - y0)) / (y1 - y0 || 1)
      positions.set(f.id, [px, py])
    }

    const ordered = [...facilities].sort((a, b) => {
      const aScore = a.at_risk || a.surplus_units ? 1 : 0
      const bScore = b.at_risk || b.surplus_units ? 1 : 0
      return aScore - bScore
    })

    return { W, H, positions, ordered }
  }, [facilities])

  return (
    <svg
      viewBox={`0 0 ${layout.W} ${layout.H}`}
      className="map-svg"
      role={decorative ? 'presentation' : 'group'}
      aria-hidden={decorative ? true : undefined}
      aria-label={
        decorative
          ? undefined
          : 'Facility supply network. Red nodes indicate predicted shortages, green rings indicate surplus stock, and dashed arcs represent recommended transfers.'
      }
    >
      {links.map((link, index) => {
        const a = layout.positions.get(link.src)
        const b = layout.positions.get(link.dst)
        if (!a || !b) return null
        const mx = (a[0] + b[0]) / 2
        const my = (a[1] + b[1]) / 2 - Math.hypot(a[0] - b[0], a[1] - b[1]) * 0.2
        return (
          <path
            key={`${link.src}-${link.dst}-${index}`}
            d={`M${a[0].toFixed(1)} ${a[1].toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${b[0].toFixed(1)} ${b[1].toFixed(1)}`}
            className="map-link"
          />
        )
      })}

      {layout.ordered.map((facility) => {
        const coords = layout.positions.get(facility.id)
        if (!coords) return null
        const kind = facility.at_risk > 0 ? 'short' : facility.surplus_units > 0 ? 'surplus' : 'ok'
        const interactive = !decorative && kind !== 'ok' && Boolean(onSelect)
        const label = `${facility.name}: ${facility.at_risk} predicted shortages, ${facility.surplus_units.toLocaleString('en-US')} surplus units`

        return (
          <circle
            key={facility.id}
            cx={coords[0]}
            cy={coords[1]}
            r={kind === 'ok' ? 2.6 : 6}
            className={`map-node ${kind}${selectedId === facility.id ? ' selected' : ''}`}
            tabIndex={interactive ? 0 : undefined}
            role={interactive ? 'button' : undefined}
            aria-label={interactive ? label : undefined}
            onClick={interactive ? () => onSelect?.(facility) : undefined}
            onKeyDown={
              interactive
                ? (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onSelect?.(facility)
                    }
                  }
                : undefined
            }
          >
            {interactive && <title>{label}</title>}
          </circle>
        )
      })}
    </svg>
  )
}

export function NetworkLegend() {
  return (
    <div className="map-legend">
      <span>
        <i className="legend-dot short" aria-hidden="true" />
        Predicted shortage
      </span>
      <span>
        <i className="legend-dot surplus" aria-hidden="true" />
        Surplus available
      </span>
      <span>
        <i className="legend-dot ok" aria-hidden="true" />
        Adequate stock
      </span>
      <span>- - - Recommended transfer</span>
    </div>
  )
}
