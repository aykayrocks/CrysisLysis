import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Accessibility, Building2, LogOut, ShieldCheck } from 'lucide-react'
import { api } from '../api/client'
import type { AuditEntry, Role } from '../api/types'
import { useSession } from '../context/SessionContext'
import { readPrefs, savePref, type ClientPrefs } from '../utils/prefs'

const ROLE_DETAILS: Record<Role, { title: string; description: string; scope: string }> = {
  admin: {
    title: 'Network administrator',
    description: 'Network-wide access to review and correct stock, and to propose and approve transfers.',
    scope: 'All facilities',
  },
  manager: {
    title: 'Facility manager',
    description: 'Can review and correct stock at the assigned facility, propose transfers into it, and approve transfers out.',
    scope: 'Assigned facility',
  },
  researcher: {
    title: 'Read-only researcher',
    description: 'Can review network information and use the isolated demo sandbox. Changes there do not alter persistent records.',
    scope: 'Network-wide, read-only',
  },
} as const

export default function Settings() {
  const { session, notify, signOut } = useSession()
  const [prefs, setPrefs] = useState<ClientPrefs>(() => readPrefs())
  const [audit, setAudit] = useState<AuditEntry[]>([])
  const isVisitor = Boolean(session?.visitor)
  const isAdmin = session?.role === 'admin' && !isVisitor

  useEffect(() => {
    if (!isAdmin) {
      setAudit([])
      return
    }
    let cancelled = false
    api<AuditEntry[]>('GET', '/api/audit')
      .then((entries) => {
        if (!cancelled) setAudit(entries.slice(0, 15))
      })
      .catch(() => {
        if (!cancelled) setAudit([])
      })
    return () => {
      cancelled = true
    }
  }, [isAdmin])

  function updatePref<K extends keyof ClientPrefs>(key: K, value: ClientPrefs[K]) {
    setPrefs(savePref(key, value))
    notify('Display preference saved on this browser.')
  }

  const roleDetails = session && !isVisitor ? ROLE_DETAILS[session.role] : null
  const facility = session?.role === 'admin'
    ? 'All facilities'
    : session?.role === 'manager'
      ? session.facility_id === null ? 'No facility assigned' : `Facility #${session.facility_id}`
      : 'No facility assigned'

  return (
    <div className="page settings-page">
      <header className="page-head">
        <p className="eyebrow">Workspace &amp; preferences</p>
        <h1>Settings</h1>
        <p>Manage your display preferences and review the access available to your account.</p>
      </header>

      {isVisitor ? (
        <>
          <section className="settings-visitor" aria-labelledby="visitor-settings-title">
            <span className="settings-icon" aria-hidden="true"><ShieldCheck size={19} /></span>
            <div>
              <h2 id="visitor-settings-title">Public demo access</h2>
              <p>You are browsing without a signed-in account. Available demo access is set by the platform.</p>
            </div>
          </section>
          <Preferences prefs={prefs} updatePref={updatePref} compact />
        </>
      ) : session && roleDetails ? (
        <>
          <section className="settings-overview" aria-labelledby="settings-account-title">
            <div className="settings-identity">
              <span className="settings-icon" aria-hidden="true"><ShieldCheck size={19} /></span>
              <div>
                <p className="settings-kicker">Account</p>
                <h2 id="settings-account-title">{session.username}</h2>
                <span className="settings-role">{roleDetails.title}</span>
              </div>
            </div>
            <div className="settings-access">
              <div className="settings-access-heading">
                <Building2 size={17} aria-hidden="true" />
                <h3>Access and scope</h3>
              </div>
              <dl>
                <div><dt>Role</dt><dd>{roleDetails.title}</dd></div>
                <div><dt>Facility</dt><dd>{facility}</dd></div>
                <div><dt>Access</dt><dd>{roleDetails.scope}</dd></div>
              </dl>
              <p>{roleDetails.description}</p>
            </div>
          </section>

          <Preferences prefs={prefs} updatePref={updatePref} />

          <section className="settings-security" aria-labelledby="settings-security-title">
            <div>
              <p className="settings-kicker">Security</p>
              <h2 id="settings-security-title">Account session</h2>
              <p>Passwords and account details cannot be changed here. Contact your platform administrator for account support.</p>
            </div>
            <button type="button" className="btn ghost" onClick={() => void signOut()}>
              <LogOut size={16} aria-hidden="true" />
              Sign out
            </button>
          </section>

          {isAdmin && <AuditSection entries={audit} />}
        </>
      ) : (
        <p className="note">Account details are unavailable until your session has loaded.</p>
      )}
    </div>
  )
}

function Preferences({
  prefs,
  updatePref,
  compact = false,
}: {
  prefs: ClientPrefs
  updatePref: <K extends keyof ClientPrefs>(key: K, value: ClientPrefs[K]) => void
  compact?: boolean
}) {
  return (
    <section className="settings-preferences" aria-labelledby="settings-preferences-title">
      <div className="settings-section-heading">
        <span className="settings-icon" aria-hidden="true"><Accessibility size={19} /></span>
        <div>
          <p className="settings-kicker">Personal preferences</p>
          <h2 id="settings-preferences-title">Display and accessibility</h2>
          {!compact && <p>These choices are saved in this browser and apply to your view.</p>}
        </div>
      </div>
      <div className="settings-pref-list">
        <PreferenceRow label="Text size" description="Choose a comfortable reading size." htmlFor="pref-text">
          <select id="pref-text" value={prefs.text ?? ''} onChange={(e) => updatePref('text', e.target.value as ClientPrefs['text'])}>
            <option value="">Standard</option>
            <option value="large">Large</option>
            <option value="xlarge">Extra large</option>
          </select>
        </PreferenceRow>
        <PreferenceRow label="Contrast" description="Increase contrast between text and the background." htmlFor="pref-contrast">
          <select id="pref-contrast" value={prefs.contrast ?? ''} onChange={(e) => updatePref('contrast', e.target.value as ClientPrefs['contrast'])}>
            <option value="">Standard</option>
            <option value="high">High contrast</option>
          </select>
        </PreferenceRow>
        <PreferenceRow label="Motion" description="Reduce interface movement." htmlFor="pref-motion">
          <select id="pref-motion" value={prefs.motion ?? ''} onChange={(e) => updatePref('motion', e.target.value as ClientPrefs['motion'])}>
            <option value="">Follow device setting</option>
            <option value="reduce">Reduce motion</option>
          </select>
        </PreferenceRow>
        {!compact && (
          <PreferenceRow label="Navigation" description="Keep the side navigation compact or expanded." htmlFor="pref-sidebar">
            <select id="pref-sidebar" value={prefs.sb ?? ''} onChange={(e) => updatePref('sb', e.target.value as ClientPrefs['sb'])}>
              <option value="">Expanded</option>
              <option value="collapsed">Compact</option>
            </select>
          </PreferenceRow>
        )}
      </div>
    </section>
  )
}

function PreferenceRow({
  label,
  description,
  htmlFor,
  children,
}: {
  label: string
  description: string
  htmlFor: string
  children: ReactNode
}) {
  return (
    <div className="settings-pref-row">
      <div>
        <label htmlFor={htmlFor}>{label}</label>
        <p>{description}</p>
      </div>
      <div className="settings-pref-control">{children}</div>
    </div>
  )
}

function AuditSection({ entries }: { entries: AuditEntry[] }) {
  return (
    <section className="settings-audit" aria-labelledby="settings-audit-title">
      <div className="settings-section-heading">
        <span className="settings-icon" aria-hidden="true"><ShieldCheck size={19} /></span>
        <div>
          <p className="settings-kicker">Administration</p>
          <h2 id="settings-audit-title">Recent account activity</h2>
          <p>Recent security and operational events recorded for this network.</p>
        </div>
      </div>
      {entries.length ? (
        <div className="table-wrap settings-audit-table">
          <table>
            <thead><tr><th scope="col">Event</th><th scope="col">Date and time</th><th scope="col">Details</th></tr></thead>
            <tbody>{entries.map((entry) => (
              <tr key={entry.id}>
                <td>{entry.action.replaceAll('_', ' ')}</td>
                <td className="num">{entry.ts}</td>
                <td>{entry.detail}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : <p className="settings-audit-empty">No recent activity is available.</p>}
    </section>
  )
}
