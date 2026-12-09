import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider } from '../context/SessionContext'
import Reports from './Reports'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Reports', () => {
  it('renders permitted manager reports and evaluation when the global example is forbidden', async () => {
    const summary = {
      items_tracked: 12,
      at_risk: 3,
      expiring: 2,
      waste_units: 17,
      transfers: 1,
      units_moved: 8,
      procurement_units: 21,
      procurement_avoided_units: 8,
      simulated: false,
      expiry_buckets: [0, 1, 1, 0, 0],
    }
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      switch (String(input)) {
        case '/api/session':
          return Response.json({ username: 'manager1', role: 'manager', facility_id: 1, visitor: false })
        case '/api/demo':
          return Response.json({ active: false, inv_overrides: {}, transfers: [], procurement: {}, summary })
        case '/api/recommendations':
          return Response.json({ summary })
        case '/api/evaluation':
          return Response.json({
            series: 10,
            alpha: 0.4,
            mae: 2.5,
            rmse: 3.1,
            wape_pct: 8,
            naive_mae: 4,
            stockout: { tp: 2, fp: 1, fn: 1, tn: 6, precision: 0.667, recall: 0.667, f1: 0.667 },
            assumptions: 'Synthetic evaluation assumptions.',
          })
        case '/api/example':
          return Response.json({ error: 'Not permitted.' }, { status: 403 })
        default:
          throw new Error(`Unexpected request: ${String(input)}`)
      }
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <MemoryRouter>
        <SessionProvider>
          <Reports />
        </SessionProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('heading', { name: 'Reports' })).toBeInTheDocument()
    expect(await screen.findByText('3 predicted shortages with explanations and suggested actions.')).toBeInTheDocument()
    expect(screen.getByText('2.5 units / week')).toBeInTheDocument()
    expect(screen.getByText('Synthetic evaluation assumptions.')).toBeInTheDocument()
    expect(screen.queryByText(/Reference worked example/)).not.toBeInTheDocument()
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/example', expect.any(Object)))
    expect(screen.getAllByRole('link', { name: /Download CSV/ }).some((link) =>
      link.getAttribute('href') === '/api/report?kind=stockout',
    )).toBe(true)
  })
})
