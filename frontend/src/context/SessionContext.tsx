import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { api, ApiError } from '../api/client'
import type { DemoState, Session } from '../api/types'

export type AuthMode = 'signin' | 'signup'

interface SessionContextValue {
  session: Session | null
  loading: boolean
  sessionError: string | null
  authMode: AuthMode | null
  toast: string
  demoState: DemoState | null
  setDemoState: (next: DemoState | null) => void
  refreshDemo: () => Promise<void>
  resetDemo: () => Promise<void>
  notify: (message: string) => void
  openAuth: (mode: AuthMode) => void
  closeAuth: () => void
  refreshSession: () => Promise<void>
  signIn: (username: string, password: string) => Promise<Session>
  signUp: (username: string, password: string) => Promise<Session>
  signOut: () => Promise<void>
}

const SessionContext = createContext<SessionContextValue | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [sessionError, setSessionError] = useState<string | null>(null)
  const [authMode, setAuthMode] = useState<AuthMode | null>(null)
  const [toast, setToast] = useState('')
  const [demoState, setDemoState] = useState<DemoState | null>(null)
  const toastTimer = useRef<number | undefined>(undefined)

  const notify = useCallback((message: string) => {
    setToast(message)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 6000)
  }, [])

  const refreshDemo = useCallback(async () => {
    try {
      const ds = await api<DemoState>('GET', '/api/demo')
      setDemoState(ds)
    } catch {
      setDemoState(null)
    }
  }, [])

  const resetDemo = useCallback(async () => {
    try {
      const ds = await api<DemoState>('POST', '/api/demo/reset', {})
      setDemoState(ds)
      notify('Demo sandbox reset to baseline synthetic data.')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to reset demo sandbox.')
    }
  }, [notify])

  const refreshSession = useCallback(async () => {
    setLoading(true)
    setSessionError(null)
    try {
      const me = await api<Session>('GET', '/api/session')
      setSession(me)
      await refreshDemo()
    } catch (err) {
      setSession(null)
      setDemoState(null)
      if (err instanceof ApiError && err.status === 401) {
        setSessionError('Sign in required for this access mode.')
      } else {
        setSessionError(err instanceof Error ? err.message : 'Unable to reach API.')
      }
    } finally {
      setLoading(false)
    }
  }, [refreshDemo])

  useEffect(() => {
    void refreshSession()
    return () => window.clearTimeout(toastTimer.current)
  }, [refreshSession])

  const openAuth = useCallback((mode: AuthMode) => setAuthMode(mode), [])
  const closeAuth = useCallback(() => setAuthMode(null), [])

  const signIn = useCallback(
    async (username: string, password: string) => {
      const me = await api<Session>('POST', '/api/login', { username, password })
      setSession(me)
      setSessionError(null)
      setAuthMode(null)
      notify(`Signed in as ${me.username} (${me.role}).`)
      return me
    },
    [notify],
  )

  const signUp = useCallback(
    async (username: string, password: string) => {
      const me = await api<Session>('POST', '/api/signup', { username, password })
      setSession(me)
      setSessionError(null)
      setAuthMode(null)
      notify('Account created with read-only researcher access.')
      return me
    },
    [notify],
  )

  const signOut = useCallback(async () => {
    try {
      await api('POST', '/api/logout', {})
    } finally {
      await refreshSession()
      notify('Signed out.')
    }
  }, [notify, refreshSession])

  return (
    <SessionContext.Provider
      value={{
        session,
        loading,
        sessionError,
        authMode,
        toast,
        demoState,
        setDemoState,
        refreshDemo,
        resetDemo,
        notify,
        openAuth,
        closeAuth,
        refreshSession,
        signIn,
        signUp,
        signOut,
      }}
    >
      {children}
    </SessionContext.Provider>
  )
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext)
  if (!ctx) throw new Error('useSession must be used inside SessionProvider')
  return ctx
}
