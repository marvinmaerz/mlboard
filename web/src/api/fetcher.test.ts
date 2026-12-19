import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './fetcher'
import { healthz } from './generated/mlboard'

function mockFetch(status: number, body: unknown) {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  vi.unstubAllGlobals()
  delete window.__MLBOARD_BASE__
})

describe('apiFetch via generated client', () => {
  it('returns the parsed body', async () => {
    const fetchMock = mockFetch(200, { ok: true })
    await expect(healthz()).resolves.toEqual({ ok: true })
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/healthz')
  })

  it('prefixes the base path', async () => {
    window.__MLBOARD_BASE__ = '/mlboard/'
    const fetchMock = mockFetch(200, { ok: true })
    await healthz()
    expect(fetchMock.mock.calls[0][0]).toBe('/mlboard/api/v1/healthz')
  })

  it('throws ApiError with status and body on failure', async () => {
    mockFetch(401, { detail: 'not authenticated' })
    const error = await healthz().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 401, body: { detail: 'not authenticated' } })
  })
})
