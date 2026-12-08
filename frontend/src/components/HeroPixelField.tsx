import { useEffect, useRef, type RefObject } from 'react'

type Rgba = [number, number, number, number]

interface HeroPixelFieldProps {
  areaRef: RefObject<HTMLElement | null>
  reduced: boolean
}

const ZONES = 6
const STEPS = 32
const FILLS = ZONES * 2 * STEPS
const HIDDEN = 0xffff
const MID = 0.5
const REVEAL_BAND = 72

// Monochromatic Graphite pixel-grid palette (aligned with #1a1a1a / #d9d9d9 / #a0a0a0)
const COLOR_REST: Rgba = [48, 48, 48, 0.48] // subtle graphite square at rest
const COLOR_PALE: Rgba = [74, 74, 74, 0.45] // softened charcoal near bottom wash
const COLOR_LIT: Rgba = [160, 160, 160, 0.9] // primary graphite highlight under cursor
const COLOR_CREST: Rgba = [138, 138, 138, 0.85] // ripple crest
const COLOR_SPARK: Rgba = [217, 217, 217, 0.9] // restrained foreground spark

const FIELD_CFG = {
  columns: 68,
  minCell: 14,
  maxCell: 22,
  restSize: 0.25,
  revealSec: 1.4,
  revealX: 50,
  revealY: 48,
}

const RIPPLE_CFG = {
  strength: 0.65,
  whiteShare: 0.18,
  everySec: 3.6,
  travelSec: 6.8,
  widthPx: 46,
  pushPx: 2.2,
}

const CURSOR_CFG = {
  radiusPx: 165,
  glow: 0.9,
  pulseSec: 3.4,
  grow: 2.15,
  follow: 0.15,
}

const GLOW_CFG = {
  strength: 0.45,
  widthPct: 95,
  heightPct: 55,
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3
}

function noise(cell: number, ring: number): number {
  const s = Math.sin(cell * 12.9898 + ring * 78.233) * 43758.5453
  return s - Math.floor(s)
}

function mix(from: Rgba, to: Rgba, t: number): Rgba {
  return [
    from[0] + (to[0] - from[0]) * t,
    from[1] + (to[1] - from[1]) * t,
    from[2] + (to[2] - from[2]) * t,
    from[3] + (to[3] - from[3]) * t,
  ]
}

function toCss([r, g, b, a]: Rgba): string {
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${a.toFixed(3)})`
}

function stopsFor(glow: number) {
  return {
    rest: mix(COLOR_REST, COLOR_PALE, glow),
    lit: mix(COLOR_LIT, COLOR_SPARK, glow * 0.45),
    crest: mix(COLOR_CREST, COLOR_SPARK, glow * 0.4),
  }
}

function primaryRamp(level: number, glow: number): string {
  const { rest, lit, crest } = stopsFor(glow)
  return toCss(level > MID ? mix(lit, crest, (level - MID) / (1 - MID)) : mix(rest, lit, level / MID))
}

function sparkRamp(level: number, glow: number): string {
  const { rest, crest } = stopsFor(glow)
  return toCss(
    level > 0.32
      ? mix(crest, COLOR_SPARK, Math.min(1, (level - 0.32) / 0.42))
      : mix(rest, crest, level / 0.32),
  )
}

function glowAt(x: number, y: number, width: number, height: number): number {
  const dx = (x - width / 2) / ((width * GLOW_CFG.widthPct) / 100)
  const dy = (height - y) / ((height * GLOW_CFG.heightPct) / 100)
  return (1 - smoothstep(0, 0.85, Math.hypot(dx, dy))) * GLOW_CFG.strength
}

/**
 * Quantised-fill HTML5 canvas pixel grid adapted for CrysisLysis's graphite + teal theme.
 * Pauses automatically when off-screen or tab-hidden, and renders statically when reduced motion is active.
 */
export function HeroPixelField({ areaRef, reduced }: HeroPixelFieldProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const area = areaRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !area || !ctx) return

    const fills = Array.from({ length: ZONES * 2 }, (_, slot) => {
      const glowLevel = Math.floor(slot / 2) / (ZONES - 1)
      const ramp = slot % 2 ? sparkRamp : primaryRamp
      return Array.from({ length: STEPS }, (__, step) => ramp(step / (STEPS - 1), glowLevel))
    }).flat()

    const counts = new Uint32Array(FILLS)
    const starts = new Uint32Array(FILLS)
    const rings: Array<{ born: number; id: number }> = []
    const pointer = { x: 0, y: 0, targetX: 0, targetY: 0, strength: 0, target: 0 }

    let width = 0
    let height = 0
    let count = 0
    let reach = 1
    let size = 0
    let cellX = new Float32Array(0)
    let cellY = new Float32Array(0)
    let fromOrigin = new Float32Array(0)
    let dirX = new Float32Array(0)
    let dirY = new Float32Array(0)
    let zone = new Uint8Array(0)
    let pulsePhase = new Float32Array(0)
    let drawX = new Float32Array(0)
    let drawY = new Float32Array(0)
    let scale = new Float32Array(0)
    let fill = new Uint16Array(0)
    let order = new Uint32Array(0)
    let started = -1
    let lastRing = -Infinity
    let ringCount = 0
    let raf = 0
    let onScreen = true

    const layout = () => {
      width = area.clientWidth
      height = area.clientHeight
      if (width <= 0 || height <= 0) return

      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const cell = clamp(width / FIELD_CFG.columns, FIELD_CFG.minCell, FIELD_CFG.maxCell)
      const cols = Math.ceil(width / cell) + 1
      const rows = Math.ceil(height / cell) + 1

      const offsetX = (width - (cols - 1) * cell) / 2
      const offsetY = (height - (rows - 1) * cell) / 2
      const originX = (width * FIELD_CFG.revealX) / 100
      const originY = (height * FIELD_CFG.revealY) / 100

      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      reach = Math.hypot(Math.max(originX, width - originX), Math.max(originY, height - originY))
      size = cell * FIELD_CFG.restSize

      count = cols * rows
      cellX = new Float32Array(count)
      cellY = new Float32Array(count)
      fromOrigin = new Float32Array(count)
      dirX = new Float32Array(count)
      dirY = new Float32Array(count)
      zone = new Uint8Array(count)
      pulsePhase = new Float32Array(count)
      drawX = new Float32Array(count)
      drawY = new Float32Array(count)
      scale = new Float32Array(count)
      fill = new Uint16Array(count)
      order = new Uint32Array(count)

      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const i = row * cols + col
          const x = offsetX + col * cell
          const y = offsetY + row * cell
          const dist = Math.hypot(x - originX, y - originY)

          cellX[i] = x
          cellY[i] = y
          fromOrigin[i] = dist
          dirX[i] = dist > 0 ? (x - originX) / dist : 0
          dirY[i] = dist > 0 ? (y - originY) / dist : 0
          zone[i] = Math.round(clamp(glowAt(x, y, width, height), 0, 1) * (ZONES - 1))
          pulsePhase[i] = noise(i, 0) * Math.PI * 2
        }
      }
    }

    const frame = (now: number) => {
      if (width <= 0 || height <= 0 || count === 0) return
      if (started < 0) started = now

      const animating = !reduced
      const progress = animating ? clamp((now - started) / (FIELD_CFG.revealSec * 1000), 0, 1) : 1
      const revealing = progress < 1
      const front = revealing ? easeOutCubic(progress) * (reach + REVEAL_BAND * 3) : Infinity
      const speed = reach / (RIPPLE_CFG.travelSec * 1000)

      if (animating && RIPPLE_CFG.everySec > 0 && now - lastRing >= RIPPLE_CFG.everySec * 1000) {
        rings.push({ born: now, id: ringCount++ })
        lastRing = now
      }

      while (rings.length && (now - rings[0].born) * speed > reach + RIPPLE_CFG.widthPx * 3) {
        rings.shift()
      }

      pointer.x += (pointer.targetX - pointer.x) * CURSOR_CFG.follow
      pointer.y += (pointer.targetY - pointer.y) * CURSOR_CFG.follow
      pointer.strength += (pointer.target - pointer.strength) * 0.08

      const lit = animating && pointer.strength > 0.01
      const pulseTime = (now / (CURSOR_CFG.pulseSec * 1000)) * Math.PI * 2

      counts.fill(0)

      for (let i = 0; i < count; i++) {
        const dist = fromOrigin[i]
        if (dist > front) {
          fill[i] = HIDDEN
          continue
        }

        const x = cellX[i]
        const y = cellY[i]
        let level = 0
        let shift = 0
        let strongest = 0
        let strongestId = -1
        let grow = 1

        if (revealing) {
          const offset = (dist - front) / REVEAL_BAND
          level += Math.exp(-offset * offset) * MID * (1 - progress)
        }

        if (animating) {
          for (const ring of rings) {
            const radius = (now - ring.born) * speed
            const offset = (dist - radius) / RIPPLE_CFG.widthPx
            if (offset > 3 || offset < -3) continue

            const band = Math.exp(-offset * offset) * Math.max(0, 1 - (radius / reach) ** 2)
            level += RIPPLE_CFG.strength * band
            shift += RIPPLE_CFG.pushPx * band

            if (band > strongest) {
              strongest = band
              strongestId = ring.id
            }
          }
        }

        if (lit) {
          const dx = x - pointer.x
          const dy = y - pointer.y
          const near = Math.hypot(dx, dy)
          if (near < CURSOR_CFG.radiusPx) {
            const falloff = (1 - near / CURSOR_CFG.radiusPx) ** 2 * pointer.strength
            const pulse = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(pulseTime + pulsePhase[i]))
            level += CURSOR_CFG.glow * MID * falloff * pulse
            grow += (CURSOR_CFG.grow - 1) * falloff
          }
        }

        const spark = strongestId >= 0 && noise(i, strongestId) < RIPPLE_CFG.whiteShare
        const index =
          (zone[i] * 2 + (spark ? 1 : 0)) * STEPS + Math.round(clamp(level, 0, 1) * (STEPS - 1))

        fill[i] = index
        counts[index]++
        drawX[i] = x + dirX[i] * shift
        drawY[i] = y + dirY[i] * shift
        scale[i] = grow
      }

      let total = 0
      for (let f = 0; f < FILLS; f++) {
        starts[f] = total
        total += counts[f]
      }

      for (let i = 0; i < count; i++) {
        if (fill[i] !== HIDDEN) order[starts[fill[i]]++] = i
      }

      ctx.clearRect(0, 0, width, height)

      let k = 0
      for (let f = 0; f < FILLS; f++) {
        const n = counts[f]
        if (!n) continue
        ctx.beginPath()
        for (const end = k + n; k < end; k++) {
          const i = order[k]
          const side = size * scale[i]
          ctx.rect(drawX[i] - side / 2, drawY[i] - side / 2, side, side)
        }
        ctx.fillStyle = fills[f]
        ctx.fill()
      }
    }

    const loop = (now: number) => {
      frame(now)
      raf = requestAnimationFrame(loop)
    }

    const play = () => {
      if (reduced || raf || !onScreen || document.hidden) return
      raf = requestAnimationFrame(loop)
    }

    const pause = () => {
      cancelAnimationFrame(raf)
      raf = 0
    }

    const relayout = () => {
      layout()
      if (reduced) frame(performance.now())
    }

    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)')

    const handlePointerMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || !finePointer.matches) return
      const rect = canvas.getBoundingClientRect()
      pointer.targetX = event.clientX - rect.left
      pointer.targetY = event.clientY - rect.top
      if (pointer.strength < 0.01) {
        pointer.x = pointer.targetX
        pointer.y = pointer.targetY
      }
      pointer.target = 1
    }

    const handlePointerLeave = () => {
      pointer.target = 0
    }

    const handleVisibilityChange = () => {
      if (document.hidden) pause()
      else play()
    }

    const resizeObserver = new ResizeObserver(relayout)
    const viewObserver = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting
      if (onScreen) play()
      else pause()
    })

    relayout()
    resizeObserver.observe(area)
    viewObserver.observe(canvas)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    if (!reduced) {
      area.addEventListener('pointermove', handlePointerMove, { passive: true })
      area.addEventListener('pointerleave', handlePointerLeave)
      window.addEventListener('blur', handlePointerLeave)
      play()
    }

    return () => {
      pause()
      resizeObserver.disconnect()
      viewObserver.disconnect()
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      area.removeEventListener('pointermove', handlePointerMove)
      area.removeEventListener('pointerleave', handlePointerLeave)
      window.removeEventListener('blur', handlePointerLeave)
    }
  }, [areaRef, reduced])

  return <canvas ref={canvasRef} className="hero-pixel-canvas" aria-hidden="true" tabIndex={-1} />
}
