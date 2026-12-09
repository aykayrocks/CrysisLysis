import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

afterEach(() => {
  cleanup()
  localStorage.clear()
  document.documentElement.removeAttribute('data-sb')
  document.documentElement.removeAttribute('data-motion')
  document.documentElement.removeAttribute('data-contrast')
  document.documentElement.removeAttribute('data-text')
})
