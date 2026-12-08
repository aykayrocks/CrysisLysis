import { useEffect, useRef, useState } from 'react'

interface AuroraLight {
  left: string
  top: string
  color: string
  pace: number
  start: number
}

const LIGHTS: AuroraLight[] = [
  { left: '-14%', top: '-30%', color: '#2dd4bf', pace: 1, start: 0 },
  { left: '42%', top: '-16%', color: '#22d3ee', pace: 1.35, start: -0.3 },
  { left: '12%', top: '34%', color: '#3b6d96', pace: 1.7, start: -0.65 },
]

export function AuroraBackdrop({
  hostRef,
  duration = 22,
  intensity = 0.18,
}: {
  hostRef: React.RefObject<HTMLElement | null>
  duration?: number
  intensity?: number
}) {
  const [active, setActive] = useState(true)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    const host = hostRef.current
    if (!host || !('IntersectionObserver' in window)) return

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (mounted.current) setActive(entry.isIntersecting)
      },
      { rootMargin: '200px' },
    )
    observer.observe(host)
    return () => {
      mounted.current = false
      observer.disconnect()
    }
  }, [hostRef])

  return (
    <div className="aurora-lights" aria-hidden="true">
      {LIGHTS.map((light, idx) => (
        <span
          key={idx}
          style={{
            left: light.left,
            top: light.top,
            background: `radial-gradient(closest-side, ${light.color}, transparent)`,
            opacity: intensity,
            animationDuration: `${duration * light.pace}s`,
            animationDelay: `${duration * light.start}s`,
            animationPlayState: active ? 'running' : 'paused',
          }}
        />
      ))}
    </div>
  )
}
