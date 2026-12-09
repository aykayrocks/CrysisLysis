import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyPrefs, prefersReducedMotion, readPrefs, savePref } from './prefs'

beforeEach(() => {
  localStorage.clear()
  document.documentElement.dataset.motion = ''
  window.matchMedia = vi.fn().mockReturnValue({ matches: false })
})

describe('accessibility preferences', () => {
  it('loads saved preferences and applies them to the document', () => {
    localStorage.setItem('cl-prefs', JSON.stringify({ text: 'large', contrast: 'high' }))

    expect(readPrefs()).toEqual({ text: 'large', contrast: 'high' })
    applyPrefs()
    expect(document.documentElement.dataset.text).toBe('large')
    expect(document.documentElement.dataset.contrast).toBe('high')
  })

  it('persists and applies a changed preference', () => {
    expect(savePref('motion', 'reduce')).toEqual({ motion: 'reduce' })
    expect(JSON.parse(localStorage.getItem('cl-prefs') ?? '{}')).toEqual({ motion: 'reduce' })
    expect(document.documentElement.dataset.motion).toBe('reduce')
  })

  it('falls back safely when stored preferences are malformed', () => {
    localStorage.setItem('cl-prefs', '{bad json')
    expect(readPrefs()).toEqual({})
  })

  it('honours both the saved motion preference and the system preference', () => {
    document.documentElement.dataset.motion = 'reduce'
    expect(prefersReducedMotion()).toBe(true)

    document.documentElement.dataset.motion = ''
    window.matchMedia = vi.fn().mockReturnValue({ matches: true })
    expect(prefersReducedMotion()).toBe(true)
  })
})
