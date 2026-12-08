import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Menu } from 'lucide-react'
import { Link, useLocation } from 'react-router'
import { NAV_MODULES } from '../config/navigation'
import { useSession } from '../context/SessionContext'
import { applyPrefs, readPrefs, savePref } from '../utils/prefs'
import { AuthDialog } from './AuthDialog'
import { Sidebar } from './Sidebar'

const ROUTE_TITLES: Record<string, string> = {
  '/': 'Overview',
  ...Object.fromEntries(NAV_MODULES.map((m) => [m.path, m.label])),
  '/diagnostics': 'API Diagnostics',
}

export function AppShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const { toast } = useSession()
  const [collapsed, setCollapsed] = useState<boolean>(() => readPrefs().sb === 'collapsed')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const mainRef = useRef<HTMLElement>(null)
  const isInitialMount = useRef(true)

  useEffect(() => {
    applyPrefs()
  }, [])

  useEffect(() => {
    document.documentElement.dataset.drawer = drawerOpen ? 'open' : ''
  }, [drawerOpen])

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setDrawerOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    const title = ROUTE_TITLES[pathname] ?? 'Overview'
    document.title = `${title} | CrysisLysis`
    setDrawerOpen(false)
    window.scrollTo(0, 0)

    if (isInitialMount.current) {
      isInitialMount.current = false
      return
    }

    const heading = mainRef.current?.querySelector('h1')
    if (heading instanceof HTMLElement) {
      heading.setAttribute('tabindex', '-1')
      heading.focus({ preventScroll: true })
    } else {
      mainRef.current?.focus({ preventScroll: true })
    }
  }, [pathname])

  function handleToggleCollapse() {
    const next = !collapsed
    setCollapsed(next)
    savePref('sb', next ? 'collapsed' : '')
  }

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <Sidebar
        collapsed={collapsed}
        onToggleCollapse={handleToggleCollapse}
        onNavigate={() => setDrawerOpen(false)}
      />

      {drawerOpen && (
        <div
          className="drawer-scrim"
          aria-hidden="true"
          onClick={() => setDrawerOpen(false)}
        />
      )}

      <div className="main-area">
        <header className="mobile-bar">
          <button
            type="button"
            className="icon-btn"
            aria-label="Open navigation"
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen((prev) => !prev)}
          >
            <Menu size={18} aria-hidden="true" />
          </button>
          <strong style={{ fontFamily: 'var(--font-display)' }}>CrysisLysis</strong>
        </header>

        <main id="main-content" ref={mainRef} className="main-content" tabIndex={-1}>
          {children}
        </main>

        <footer className="app-footer">
          <span>
            All data is synthetic. Every figure is a simulated prediction, not a confirmed clinical event or real-world outcome.
          </span>
          <div className="footer-links">
            <span>Synthetic Simulation Environment</span>
            <Link to="/diagnostics">API Diagnostics</Link>
          </div>
        </footer>
      </div>

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}

      <AuthDialog />
    </div>
  )
}
