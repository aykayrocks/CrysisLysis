import { useEffect, useRef, useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { ApiError } from '../api/client'
import { useSession } from '../context/SessionContext'

export function AuthDialog() {
  const { authMode, closeAuth, openAuth, signIn, signUp } = useSession()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const usernameRef = useRef<HTMLInputElement>(null)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const isSignUp = authMode === 'signup'

  useEffect(() => {
    const dlg = dialogRef.current
    if (!dlg) return
    if (authMode) {
      setError('')
      setPassword('')
      if (!dlg.open) dlg.showModal()
      window.setTimeout(() => usernameRef.current?.focus(), 0)
    } else if (dlg.open) {
      dlg.close()
    }
  }, [authMode])

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      if (isSignUp) {
        await signUp(username.trim(), password)
      } else {
        await signIn(username.trim(), password)
      }
      setUsername('')
      setPassword('')
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message)
      } else {
        setError('Authentication request failed.')
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="cl-dialog"
      aria-labelledby="auth-dialog-title"
      onCancel={(e) => {
        e.preventDefault()
        closeAuth()
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) closeAuth()
      }}
    >
      <div className="dialog-head">
        <h2 id="auth-dialog-title">{isSignUp ? 'Create an account' : 'Sign in to CrysisLysis'}</h2>
        <button type="button" className="icon-btn" aria-label="Close dialog" onClick={closeAuth}>
          <X size={17} aria-hidden="true" />
        </button>
      </div>

      <form className="dialog-body" onSubmit={handleSubmit}>
        <div>
          <label htmlFor="auth-username">
            {isSignUp ? 'Choose a username (3–32 lowercase chars, digits, _)' : 'Username'}
          </label>
          <input
            ref={usernameRef}
            id="auth-username"
            name="username"
            type="text"
            autoComplete="username"
            maxLength={32}
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </div>

        <div>
          <label htmlFor="auth-password">
            {isSignUp ? 'Choose a password (minimum 10 characters)' : 'Password'}
          </label>
          <input
            id="auth-password"
            name="password"
            type="password"
            autoComplete={isSignUp ? 'new-password' : 'current-password'}
            minLength={isSignUp ? 10 : undefined}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>

        {error && (
          <p className="err-text" role="alert">
            {error}
          </p>
        )}

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
          <button type="submit" className="btn" disabled={submitting}>
            {submitting ? 'Submitting…' : isSignUp ? 'Create account' : 'Sign in'}
          </button>
          <button
            type="button"
            onClick={() => openAuth(isSignUp ? 'signin' : 'signup')}
            style={{
              background: 'none',
              border: 0,
              padding: '0.25rem 0',
              color: 'var(--mute)',
              font: 'inherit',
              fontSize: '0.84rem',
              textDecoration: 'underline',
              textUnderlineOffset: '3px',
              cursor: 'pointer',
            }}
          >
            {isSignUp ? 'I already have an account' : 'Create an account'}
          </button>
        </div>

        <p className="note" style={{ margin: 0 }}>
          {isSignUp
            ? 'Self-service accounts are created with read-only researcher access. Facility manager and administrator roles are issued by an operator.'
            : 'Operator and demo credentials are verified directly against the Python backend session API.'}
        </p>
      </form>
    </dialog>
  )
}
