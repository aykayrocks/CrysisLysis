import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DemoState, Session, TransferRecommendation } from '../api/types'
import { SessionProvider } from '../context/SessionContext'
import { ApproveTransferButton, mayApproveTransfer, TransferPlanView } from './TransferPlanView'

const transfer: TransferRecommendation = {
  src: 3,
  src_name: 'Source Facility',
  dst: 1,
  dst_name: 'Destination Facility',
  medicine: 4,
  medicine_name: 'Amoxicillin',
  qty: 120,
  transit_days: 2,
  km: 60,
  src_expiry: '2027-03-01',
  dst_qty: 20,
  dst_rate: 10,
  dst_lead: 7,
  src_qty: 800,
  src_safety: 100,
  src_days_exp: 90,
}

const session: Session = { username: 'manager3', role: 'manager', facility_id: 3, visitor: false }
const emptyDemo: DemoState = {
  active: false,
  inv_overrides: {},
  transfers: [],
  procurement: {},
  summary: {
    items_tracked: 0, at_risk: 0, expiring: 0, waste_units: 0, transfers: 0, units_moved: 0,
    procurement_units: 0, procurement_avoided_units: 0, simulated: true, expiry_buckets: [],
  },
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('transfer planning and approval', () => {
  it('shows the feasibility checks calculated from the transfer details', () => {
    render(<TransferPlanView transfer={transfer} />)

    expect(screen.getByText('Feasible')).toBeInTheDocument()
    expect(screen.getByText(/Source Facility keeps 680 units/)).toBeInTheDocument()
    expect(screen.getByText(/Destination Facility needs the stock/)).toBeInTheDocument()
    expect(screen.getByText('14.0 days', { selector: 'dd' })).toBeInTheDocument()
  })

  it('limits persistent approval to administrators and the source facility manager', () => {
    expect(mayApproveTransfer(session, 3)).toBe(true)
    expect(mayApproveTransfer(session, 2)).toBe(false)
    expect(mayApproveTransfer({ ...session, role: 'admin', facility_id: null }, 2)).toBe(true)
    expect(mayApproveTransfer({ ...session, role: 'researcher' }, 3)).toBe(false)
    expect(mayApproveTransfer(null, 3)).toBe(false)
  })

  it('creates a proposal before approval and calls back only after success', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const path = String(input)
      if (path === '/api/session') return Response.json(session)
      if (path === '/api/demo') return Response.json(emptyDemo)
      if (path === '/api/transfers' && init?.method === 'GET') return Response.json([])
      if (path === '/api/transfers' && init?.method === 'POST') return Response.json({ id: 41 })
      if (path === '/api/transfers/41/approve') return Response.json({ id: 41, status: 'executed' })
      throw new Error(`Unexpected request: ${path}`)
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const onApproved = vi.fn()
    render(
      <SessionProvider>
        <ApproveTransferButton transfer={transfer} onApproved={onApproved} />
      </SessionProvider>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Approve transfer' }))

    await waitFor(() => expect(onApproved).toHaveBeenCalledOnce())
    const calls = fetchMock.mock.calls.map(([path]) => String(path))
    expect(calls.indexOf('/api/transfers')).toBeLessThan(calls.indexOf('/api/transfers/41/approve'))
    const proposalRequest = fetchMock.mock.calls.find(([path, init]) => String(path) === '/api/transfers' && init?.method === 'POST')
    expect(JSON.parse(String(proposalRequest?.[1]?.body))).toEqual({ src: 3, dst: 1, medicine: 4, qty: 120 })
  })

  it('does not create a proposal when the user declines confirmation', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const path = String(input)
      if (path === '/api/session') return Response.json(session)
      if (path === '/api/demo') return Response.json(emptyDemo)
      throw new Error(`Unexpected request: ${path}`)
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    const onApproved = vi.fn()
    render(
      <SessionProvider>
        <ApproveTransferButton transfer={transfer} onApproved={onApproved} />
      </SessionProvider>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Approve transfer' }))

    await waitFor(() => expect(window.confirm).toHaveBeenCalledOnce())
    expect(fetchMock.mock.calls.some(([path, init]) => String(path) === '/api/transfers' && init?.method === 'POST')).toBe(false)
    expect(onApproved).not.toHaveBeenCalled()
  })
})
