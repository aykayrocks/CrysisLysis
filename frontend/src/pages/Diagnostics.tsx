import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, ApiError } from '../api/client'
import type { RecommendationsSummary, Session } from '../api/types'

interface Check { name: string; ok: boolean; detail: string }

// Phase 1 only: proves the dev server reaches the Python API with the same session, CSRF and header behaviour.
// This is not a migrated application page and is replaced from Phase 2 onwards.
export default function Diagnostics() {
  const [session, setSession] = useState<Session | null>(null)
  const [checks, setChecks] = useState<Check[]>([])
  const [message, setMessage] = useState('')

  const run = useCallback(async () => {
    const out: Check[] = []
    try {
      const s = await api<Session>('GET', '/api/session')
      setSession(s)
      out.push({ name: 'Session retrieved (GET /api/session)', ok: true, detail: `${s.username}, role ${s.role}, visitor ${String(s.visitor)}` })
      const r = await api<{ summary: RecommendationsSummary }>('GET', '/api/recommendations')
      out.push({ name: 'Authenticated read (GET /api/recommendations)', ok: r.summary.items_tracked > 0, detail: `${r.summary.items_tracked} stock lines, ${r.summary.at_risk} predicted shortages` })
    } catch (e) {
      out.push({ name: 'API reachable through the dev proxy', ok: false, detail: e instanceof Error ? e.message : String(e) })
    }
    const noHeader = await fetch('/api/logout', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    out.push({ name: 'CSRF guard: write without X-Requested-With is refused', ok: noHeader.status === 403, detail: `status ${noHeader.status}` })
    const head = await fetch('/api/session', { credentials: 'same-origin' })
    out.push({ name: 'Backend security headers pass through the proxy', ok: head.headers.get('x-content-type-options') === 'nosniff' && !!head.headers.get('content-security-policy'), detail: `nosniff: ${head.headers.get('x-content-type-options')}, CSP present: ${!!head.headers.get('content-security-policy')}` })
    setChecks(out)
  }, [])

  useEffect(() => { void run() }, [run])

  async function signIn(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    try {
      await api<Session>('POST', '/api/login', { username: f.get('username'), password: f.get('password') })
      setMessage('Signed in.')
    } catch (err) { setMessage(err instanceof ApiError ? `${err.message} (status ${err.status})` : 'Sign-in failed.') }
    await run()
  }
  async function signOut() {
    try { await api('POST', '/api/logout', {}); setMessage('Signed out; a visitor session is issued again.') } catch (err) { setMessage(String(err)) }
    await run()
  }

  return (
    <main>
      <h1>React scaffold: connectivity check</h1>
      <p className="note">Phase 1 diagnostics. The application pages have not been migrated; the existing frontend still runs from the Python server.</p>
      <h2>Checks</h2>
      <table>
        <caption className="note">Results against the live Python API</caption>
        <thead><tr><th scope="col">Check</th><th scope="col">Result</th><th scope="col">Detail</th></tr></thead>
        <tbody>
          {checks.map(c => (
            <tr key={c.name}><th scope="row">{c.name}</th><td className={c.ok ? 'pass' : 'fail'}>{c.ok ? 'Pass' : 'Fail'}</td><td>{c.detail}</td></tr>
          ))}
        </tbody>
      </table>
      <h2>Session</h2>
      <p>{session ? `${session.username} (${session.role}${session.visitor ? ', public visitor' : ''})` : 'No session yet.'}</p>
      <form onSubmit={signIn}>
        <label htmlFor="u">Username</label><input id="u" name="username" autoComplete="username" required />
        <label htmlFor="p">Password</label><input id="p" name="password" type="password" autoComplete="current-password" required />
        <p><button type="submit">Sign in</button><button type="button" onClick={signOut}>Sign out</button></p>
      </form>
      <p role="status" className="note">{message}</p>
    </main>
  )
}
