import { useEffect, useState } from 'react'
import { prefersReducedMotion } from '../utils/prefs'

export function CountUp({ value, suffix = '' }: { value: number; suffix?: string }) {
  const [display, setDisplay] = useState(() => (prefersReducedMotion() || value < 2 ? value : 0))

  useEffect(() => {
    if (prefersReducedMotion() || value < 2) {
      setDisplay(value)
      return
    }

    let frameId = 0
    const start = performance.now()
    const duration = 680

    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - progress, 3)
      setDisplay(Math.round(value * eased))
      if (progress < 1) {
        frameId = requestAnimationFrame(tick)
      }
    }

    frameId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frameId)
  }, [value])

  return (
    <>
      {display.toLocaleString('en-US')}
      {suffix}
    </>
  )
}
