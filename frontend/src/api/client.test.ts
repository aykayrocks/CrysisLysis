import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from './client'

afterEach(() => vi.unstubAllGlobals())

describe('api client', () => {
  it('sends same-origin JSON requests with the CSRF header and returns JSON', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ username: 'manager1' }), { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(api('POST', '/api/login', { username: 'manager1', password: 'secret' }))
      .resolves.toEqual({ username: 'manager1' })

    expect(fetchMock).toHaveBeenCalledWith('/api/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'ms' },
      body: JSON.stringify({ username: 'manager1', password: 'secret' }),
    })
  })

  it('surfaces the backend error and status as ApiError', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Not permitted.' }), { status: 403 }),
    ))

    await expect(api('POST', '/api/transfers/8/approve', {})).rejects.toMatchObject({
      name: 'ApiError',
      status: 403,
      message: 'Not permitted.',
    })
  })

  it('uses a generic error when an error response is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(
      new Response('unavailable', { status: 502 }),
    ))

    await expect(api('GET', '/api/recommendations')).rejects.toMatchObject({
      status: 502,
      message: 'Request failed.',
    })
  })
})
