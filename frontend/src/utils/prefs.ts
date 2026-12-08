export interface ClientPrefs {
  sb?: 'collapsed' | ''
  motion?: 'reduce' | ''
  contrast?: 'high' | ''
  text?: 'large' | 'xlarge' | ''
}

const PREFS_KEY = 'cl-prefs'

export function readPrefs(): ClientPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    return raw ? (JSON.parse(raw) as ClientPrefs) : {}
  } catch {
    return {}
  }
}

export function applyPrefs(prefs: ClientPrefs = readPrefs()): ClientPrefs {
  const ds = document.documentElement.dataset
  ds.sb = prefs.sb ?? ''
  ds.motion = prefs.motion ?? ''
  ds.contrast = prefs.contrast ?? ''
  ds.text = prefs.text ?? ''
  return prefs
}

export function savePref<K extends keyof ClientPrefs>(key: K, value: ClientPrefs[K]): ClientPrefs {
  const next: ClientPrefs = { ...readPrefs(), [key]: value }
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
  return applyPrefs(next)
}

export function prefersReducedMotion(): boolean {
  return (
    document.documentElement.dataset.motion === 'reduce' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}
