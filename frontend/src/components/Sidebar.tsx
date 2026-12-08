import { ChevronLeft, ChevronRight, LogIn, LogOut } from 'lucide-react'
import { Link, useLocation } from 'react-router'
import { NAV_MODULES } from '../config/navigation'
import { useSession } from '../context/SessionContext'

interface SidebarProps {
  collapsed: boolean
  onToggleCollapse: () => void
  onNavigate?: () => void
}

export function Sidebar({ collapsed, onToggleCollapse, onNavigate }: SidebarProps) {
  const { pathname } = useLocation()
  const { session, loading, openAuth, signOut } = useSession()

  const activePath = pathname === '/' ? '/overview' : pathname
  const isAuthenticated = Boolean(session && !session.visitor)

  return (
    <aside className="sidebar" aria-label="Primary navigation">
      <div className="sb-header">
        <Link className="brand-link" to="/overview" onClick={onNavigate}>
          <span className="brand-mark" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 13h4l2.5-6 3.5 11 2.5-5H21" />
            </svg>
          </span>
          <span className="sb-label">CrysisLysis</span>
        </Link>

        <button
          type="button"
          className="icon-btn sb-collapse-btn"
          onClick={onToggleCollapse}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-expanded={!collapsed}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronRight size={17} aria-hidden="true" /> : <ChevronLeft size={17} aria-hidden="true" />}
        </button>
      </div>

      <nav className="sb-nav" aria-label="Modules">
        {NAV_MODULES.map((item) => {
          const Icon = item.icon
          const isCurrent = activePath === item.path
          return (
            <Link
              key={item.id}
              to={item.path}
              className="sb-link"
              aria-current={isCurrent ? 'page' : undefined}
              title={collapsed ? item.label : undefined}
              onClick={onNavigate}
            >
              <Icon className="sb-icon" aria-hidden="true" />
              <span className="sb-label">{item.label}</span>
            </Link>
          )
        })}
      </nav>

      <div className="sb-bottom">
        {isAuthenticated && session ? (
          <>
            <div className="sb-user-card">
              <span className="sb-user-name">{session.username}</span>
              <span className="sb-user-role">{session.role}</span>
            </div>
            <button
              type="button"
              className="sb-auth-btn"
              onClick={() => {
                onNavigate?.()
                void signOut()
              }}
              title={collapsed ? 'Sign Out' : undefined}
            >
              <LogOut className="sb-icon" aria-hidden="true" />
              <span className="sb-label">Sign Out</span>
            </button>
          </>
        ) : (
          <>
            {!loading && session?.visitor && (
              <div className="sb-user-card">
                <span className="sb-user-name">{session.username}</span>
                <span className="sb-user-role">Visitor · Read-only</span>
              </div>
            )}
            <button
              type="button"
              className="sb-auth-btn"
              onClick={() => {
                onNavigate?.()
                openAuth('signin')
              }}
              title={collapsed ? 'Sign In' : undefined}
            >
              <LogIn className="sb-icon" aria-hidden="true" />
              <span className="sb-label">Sign In</span>
            </button>
          </>
        )}
      </div>
    </aside>
  )
}
