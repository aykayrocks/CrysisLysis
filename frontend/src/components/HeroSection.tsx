import { useRef, useSyncExternalStore } from 'react'
import { ArrowDown, ArrowRight } from 'lucide-react'
import { LazyMotion, MotionConfig, domMax, m } from 'motion/react'
import type { MapResponse, RecommendationsSummary } from '../api/types'
import { HeroPixelField } from './HeroPixelField'

interface HeroSectionProps {
  summary: RecommendationsSummary | null
  mapData: MapResponse | null
  loading: boolean
  sessionError: string | null
  error: string | null
  onExploreDashboard: () => void
  onOpenHowItWorks: () => void
}

const EASE_OUT = [0.22, 1, 0.36, 1] as const
const REDUCED_QUERY = '(prefers-reduced-motion: reduce)'

function subscribeReduced(onChange: () => void) {
  const mq = window.matchMedia(REDUCED_QUERY)
  mq.addEventListener('change', onChange)
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-motion'],
  })
  return () => {
    mq.removeEventListener('change', onChange)
    observer.disconnect()
  }
}

function getReducedSnapshot(): boolean {
  return (
    document.documentElement.dataset.motion === 'reduce' ||
    window.matchMedia(REDUCED_QUERY).matches
  )
}

function useReducedMotionPref(): boolean {
  return useSyncExternalStore(subscribeReduced, getReducedSnapshot, () => false)
}

function TitleRevealLine({
  delay,
  text,
  accentWord,
}: {
  delay: number
  text: string
  accentWord?: string
}) {
  return (
    <span className="hero-title-mask">
      <m.span
        className="hero-title-line"
        initial={{ opacity: 0, y: '75%', filter: 'blur(8px)' }}
        animate={{ opacity: 1, y: '0%', filter: 'blur(0px)' }}
        transition={{ duration: 0.78, delay, ease: EASE_OUT }}
      >
        {text}
        {accentWord && (
          <>
            {' '}
            <span className="hero-title-accent">{accentWord}</span>
          </>
        )}
      </m.span>
    </span>
  )
}

export function HeroSection({
  summary,
  mapData,
  loading,
  sessionError,
  error,
  onExploreDashboard,
  onOpenHowItWorks,
}: HeroSectionProps) {
  const heroRef = useRef<HTMLElement>(null)
  const reduced = useReducedMotionPref()

  const rise = (delay: number) => ({
    initial: { opacity: 0, y: 12 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.54, delay, ease: EASE_OUT },
  })

  return (
    <LazyMotion features={domMax}>
      <MotionConfig reducedMotion={reduced ? 'always' : 'user'}>
        <section
          ref={heroRef}
          className="hero hero-graphite"
          aria-labelledby="hero-heading"
          data-reduced={reduced ? 'true' : undefined}
        >
          <div className="hero-wash" aria-hidden="true" />
          <HeroPixelField areaRef={heroRef} reduced={reduced} />

          <div className="hero-center">
            <m.div {...rise(0.08)} className="hero-brand">
              <span className="hero-brand-mark" aria-hidden="true">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M3 13h4l2.5-6 3.5 11 2.5-5H21" />
                </svg>
              </span>
              <span>CrysisLysis</span>
            </m.div>

            <m.p {...rise(0.14)} className="hero-brand-desc">
              Medicine supply intelligence across connected healthcare facilities.
            </m.p>

            <h1 id="hero-heading" className="hero-title">
              <span className="sr-only">See shortages coming. Move medicine smarter.</span>
              <span aria-hidden="true">
                <TitleRevealLine delay={0.22} text="See shortages coming." />
                <TitleRevealLine delay={0.32} text="Move medicine" accentWord="smarter." />
              </span>
            </h1>

            <m.p {...rise(0.42)} className="hero-lead">
              Predict facility stockouts before supplier delays hit, uncover surplus inventory before
              expiry, and coordinate constraint-verified redistribution.
            </m.p>

            <m.div {...rise(0.5)} className="hero-cta">
              <button type="button" className="btn" onClick={onExploreDashboard}>
                <span>Explore dashboard</span>
                <ArrowRight size={16} aria-hidden="true" />
              </button>
              <button type="button" className="btn ghost" onClick={onOpenHowItWorks}>
                See how it works
              </button>
            </m.div>

            <m.p {...rise(0.58)} className="hero-meta">
              {summary && mapData ? (
                <span>
                  <strong className="num">
                    {mapData.facilities.length.toLocaleString('en-US')}
                  </strong>{' '}
                  facilities ·{' '}
                  <strong className="num">
                    {summary.items_tracked.toLocaleString('en-US')}
                  </strong>{' '}
                  stock lines ·{' '}
                  <strong className="num">
                    {summary.transfers.toLocaleString('en-US')}
                  </strong>{' '}
                  redistribution opportunities (synthetic dataset)
                </span>
              ) : sessionError ? (
                <span>{sessionError}</span>
              ) : error ? (
                <span>Backend telemetry unavailable ({error}).</span>
              ) : loading ? (
                <span>Connecting to supply intelligence backend…</span>
              ) : (
                <span>Synthetic clinical supply network ready.</span>
              )}
            </m.p>
          </div>

          <a
            className="scroll-cue"
            href="#overview-dashboard"
            onClick={(e) => {
              e.preventDefault()
              onExploreDashboard()
            }}
          >
            <span>Scroll to dashboard</span>
            <ArrowDown size={14} aria-hidden="true" />
          </a>
        </section>
      </MotionConfig>
    </LazyMotion>
  )
}
