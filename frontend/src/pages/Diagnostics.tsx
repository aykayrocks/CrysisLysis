import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, ApiError } from '../api/client'
import type { RecommendationsResponse, Session } from '../api/types'
import { useSession } from '../context/SessionContext'

interface Check {
  name: string
  ok: boolean
  detail: string
}

// Preserved from Phase 1: verifies Vite proxy, session cookie, CSRF protection, and backend security headers.
export default function Diagnostics() {
  const { refreshSession } = useSession()
  const [session, setSession] = useState<Session | null>(null)
  const [checks, setChecks] = useState<Check[]>([])
  const [message, setMessage] = useState('')

  const run = useCallback(async () => {
    const out: Check[] = []
    try {
      const s = await api<Session>('GET', '/api/session')
      setSession(s)
      out.push({
        name: 'Session retrieved (GET /api/session)',
        ok: true,
        detail: `${s.username}, role ${s.role}, visitor ${String(s.visitor)}`,
      })
      const r = await api<RecommendationsResponse>('GET', '/api/recommendations')
      out.push({
        name: 'Authenticated read (GET /api/recommendations)',
        ok: r.summary.items_tracked > 0,
        detail: `${r.summary.items_tracked} stock lines, ${r.summary.at_risk} predicted shortages`,
      })
    } catch (e) {
      out.push({
        name: 'API reachable through the dev proxy',
        ok: false,
        detail: e instanceof Error ? e.message : String(e),
      })
    }
    const noHeader = await fetch('/api/logout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
    out.push({
      name: 'CSRF guard: write without X-Requested-With is refused',
      ok: noHeader.status === 403,
      detail: `status ${noHeader.status}`,
    })
    const head = await fetch('/api/session', { credentials: 'same-origin' })
    out.push({
      name: 'Backend security headers pass through the proxy',
      ok:
        head.headers.get('x-content-type-options') === 'nosniff' &&
        Boolean(head.headers.get('content-security-policy')),
      detail: `nosniff: ${head.headers.get('x-content-type-options')}, CSP present: ${Boolean(head.headers.get('content-security-policy'))}`,
    })
    setChecks(out)
  }, [])

  useEffect(() => {
    void run()
  }, [run])

  async function signIn(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    try {
      await api<Session>('POST', '/api/login', {
        username: f.get('username'),
        password: f.get('password'),
      })
      setMessage('Signed in.')
      await refreshSession()
    } catch (err) {
      setMessage(err instanceof ApiError ? `${err.message} (status ${err.status})` : 'Sign-in failed.')
    }
    await run()
  }

  async function signOut() {
    try {
      await api('POST', '/api/logout', {})
      setMessage('Signed out; a visitor session is issued again.')
      await refreshSession()
    } catch (err) {
      setMessage(String(err))
    }
    await run()
  }

  return (
    <div className="page">
      <header className="page-head">
        <p className="eyebrow">System Verification</p>
        <h1>API Connectivity Diagnostics</h1>
        <p>
          Preserved Phase 1 connectivity suite. Verifies that the Vite proxy, Python session
          cookies, CSRF guard, and security headers function identically to production.
        </p>
      </header>

      <div style={{ display: 'grid', gap: '1.25rem', maxWidth: '58rem' }}>
        <section className="panel" aria-labelledby="diag-checks-title">
          <div className="panel-head">
            <h2 id="diag-checks-title">Checks against live Python API</h2>
            <button type="button" className="btn ghost sm" onClick={() => void run()}>
              Re-run checks
            </button>
          </div>
          <div className="table-wrap">
            <table>
              <caption className="sr-only">Results against the live Python API</caption>
              <thead>
                <tr>
                  <th scope="col">Check</th>
                  <th scope="col">Result</th>
                  <th scope="col">Detail</th>
                </tr>
              </thead>
              <tbody>
                {checks.map((c) => (
                  <tr key={c.name}>
                    <th scope="row">{c.name}</th>
                    <td className={c.ok ? 'pass' : 'fail'}>{c.ok ? 'Pass' : 'Fail'}</td>
                    <td className="num" style={{ fontSize: '0.82rem' }}>
                      {c.detail}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel" aria-labelledby="diag-session-title">
          <div className="panel-head">
            <h2 id="diag-session-title">Session Probe</h2>
          </div>
          <p style={{ marginTop: 0 }}>
            {session
              ? `${session.username} (${session.role}${session.visitor ? ', public visitor' : ''})`
              : 'No session yet.'}
          </p>
          <form onSubmit={signIn} style={{ display: 'grid', gap: '0.85rem', maxWidth: '24rem' }}>
            <div>
              <label htmlFor="diag-u">Username</label>
              <input id="diag-u" name="username" type="text" autoComplete="username" required />
            </div>
            <div>
              <label htmlFor="diag-p">Password</label>
              <input
                id="diag-p"
                name="password"
                type="password"
                autoComplete="current-password"
                required
              />
            </div>
            <div className="hero-cta">
              <button type="submit" className="btn sm">
                Sign in
              </button>
              <button type="button" className="btn ghost sm" onClick={signOut}>
                Sign out
              </button>
            </div>
          </form>
          {message && (
            <p role="status" className="note" style={{ marginBottom: 0, marginTop: '0.75rem' }}>
              {message}
            </p>
          )}
        </section>
      </div>
    </div>
  )
}
