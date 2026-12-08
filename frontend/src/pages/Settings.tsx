import { useEffect, useState } from 'react'
import { Stethoscope } from 'lucide-react'
import { Link } from 'react-router'
import { api } from '../api/client'
import type { AuditEntry, MetricsResponse } from '../api/types'
import { useSession } from '../context/SessionContext'
import { readPrefs, savePref, type ClientPrefs } from '../utils/prefs'

const ROLE_DESCRIPTIONS: Record<string, string> = {
  admin: 'Administrator: view everything, correct stock, propose and approve transfers.',
  manager:
    'Facility manager: view and correct stock for the assigned facility, propose transfers into it and approve transfers out of it.',
  researcher:
    'Researcher: read-only access to the persistent network. Can experiment in the isolated demo sandbox without altering database records.',
}

export default function Settings() {
  const { session, notify } = useSession()
  const [prefs, setPrefs] = useState<ClientPrefs>(() => readPrefs())
  const [metrics, setMetrics] = useState<MetricsResponse | null>(null)
  const [audit, setAudit] = useState<AuditEntry[]>([])

  const isAdmin = session?.role === 'admin' && !session.visitor

  useEffect(() => {
    if (!isAdmin) {
      setMetrics(null)
      setAudit([])
      return
    }

    let cancelled = false
    Promise.all([
      api<MetricsResponse>('GET', '/api/metrics'),
      api<AuditEntry[]>('GET', '/api/audit'),
    ])
      .then(([m, a]) => {
        if (cancelled) return
        setMetrics(m)
        setAudit(a.slice(0, 15))
      })
      .catch(() => {
        // Ignore if not permitted
      })

    return () => {
      cancelled = true
    }
  }, [isAdmin])

  function updatePref<K extends keyof ClientPrefs>(key: K, value: ClientPrefs[K]) {
    const next = savePref(key, value)
    setPrefs(next)
    notify('Display preference saved.')
  }

  return (
    <div className="page">
      <header className="page-head">
        <p className="eyebrow">Preferences &amp; Access</p>
        <h1>Settings</h1>
        <p>
          Display preferences are stored in this browser only. The interface also follows your
          operating system’s reduced-motion and contrast settings.
        </p>
      </header>

      <div className="dash" style={{ padding: 0 }}>
        <section className="panel s6" aria-labelledby="prefs-title">
          <header className="panel-head">
            <h2 id="prefs-title">Accessibility and display</h2>
          </header>

          <div style={{ display: 'grid', gap: '0.9rem' }}>
            <div>
              <label htmlFor="pref-motion">Motion</label>
              <select
                id="pref-motion"
                value={prefs.motion ?? ''}
                onChange={(e) => updatePref('motion', e.target.value as ClientPrefs['motion'])}
              >
                <option value="">Follow system setting</option>
                <option value="reduce">Reduce motion</option>
              </select>
            </div>

            <div>
              <label htmlFor="pref-text">Text size</label>
              <select
                id="pref-text"
                value={prefs.text ?? ''}
                onChange={(e) => updatePref('text', e.target.value as ClientPrefs['text'])}
              >
                <option value="">Standard</option>
                <option value="large">Large (112%)</option>
                <option value="xlarge">Extra large (125%)</option>
              </select>
            </div>

            <div>
              <label htmlFor="pref-contrast">Contrast</label>
              <select
                id="pref-contrast"
                value={prefs.contrast ?? ''}
                onChange={(e) =>
                  updatePref('contrast', e.target.value as ClientPrefs['contrast'])
                }
              >
                <option value="">Standard</option>
                <option value="high">High contrast</option>
              </select>
            </div>

            <div>
              <label htmlFor="pref-sb">Sidebar</label>
              <select
                id="pref-sb"
                value={prefs.sb ?? ''}
                onChange={(e) => updatePref('sb', e.target.value as ClientPrefs['sb'])}
              >
                <option value="">Expanded</option>
                <option value="collapsed">Collapsed</option>
              </select>
            </div>
          </div>
        </section>

        <section className="panel s6" aria-labelledby="role-title">
          <header className="panel-head">
            <h2 id="role-title">Profile and role</h2>
          </header>

          <dl className="kv-dl">
            <div className="kv-pair">
              <dt>Signed in as</dt>
              <dd>{session ? (session.visitor ? 'Public visitor' : session.username) : 'Not signed in'}</dd>
            </div>
            <div className="kv-pair">
              <dt>Role</dt>
              <dd className="num">{session?.role ?? 'none'}</dd>
            </div>
            <div className="kv-pair">
              <dt>Facility</dt>
              <dd className="num">
                {session?.facility_id ? `#${session.facility_id}` : 'All (synthetic network)'}
              </dd>
            </div>
          </dl>

          {session && (
            <p className="note" style={{ marginTop: '0.9rem' }}>
              {ROLE_DESCRIPTIONS[session.role] ?? ''}
            </p>
          )}

          <p className="note">
            Permissions are enforced by the Python backend, not by this page. Use Sign In or Sign Up
            at the bottom of the sidebar to switch accounts.
          </p>

          <div className="hero-cta" style={{ marginTop: '0.75rem' }}>
            <Link to="/diagnostics" className="btn ghost sm">
              <Stethoscope size={15} aria-hidden="true" />
              Open API Diagnostics
            </Link>
          </div>
        </section>

        {isAdmin && metrics && (
          <section className="panel s12" aria-labelledby="admin-metrics-title">
            <header className="panel-head">
              <h2 id="admin-metrics-title">Backend engine metrics (Admin)</h2>
            </header>
            <div className="kv-grid" style={{ borderTop: 0, paddingTop: 0, marginTop: 0 }}>
              <div className="kv-item">
                <small>Cache hits</small>
                <strong>{metrics.hits}</strong>
              </div>
              <div className="kv-item">
                <small>Engine recomputes</small>
                <strong>{metrics.computes}</strong>
              </div>
              <div className="kv-item">
                <small>Last compute</small>
                <strong>{metrics.last_ms} ms</strong>
              </div>
              <div className="kv-item">
                <small>Peak RSS</small>
                <strong>{metrics.max_rss_mb} MB</strong>
              </div>
            </div>
          </section>
        )}

        {isAdmin && audit.length > 0 && (
          <section className="panel s12" aria-labelledby="admin-audit-title">
            <header className="panel-head">
              <h2 id="admin-audit-title">Recent audit log (Admin)</h2>
            </header>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">ID</th>
                    <th scope="col">Timestamp</th>
                    <th scope="col">Action</th>
                    <th scope="col">Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {audit.map((entry) => (
                    <tr key={entry.id}>
                      <th scope="row" className="num">
                        {entry.id}
                      </th>
                      <td className="num">{entry.ts}</td>
                      <td>{entry.action}</td>
                      <td className="num" style={{ fontSize: '0.78rem' }}>
                        {entry.detail}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
