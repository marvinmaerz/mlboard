// Custom fetch used by every orval-generated function (see orval.config.ts).
// - Prefixes the base path, so the SPA works when the server is mounted under a
//   reverse-proxy prefix (MLBOARD_BASE_PATH; the server injects window.__MLBOARD_BASE__).
// - Sends the session cookie (same origin).
// - Throws ApiError on non-2xx, so TanStack Query treats it as an error; a 401 is
//   what the login flow (M5) will react to.

declare global {
  interface Window {
    __MLBOARD_BASE__?: string
  }
}

export class ApiError<TBody = unknown> extends Error {
  readonly status: number
  readonly body: TBody

  constructor(status: number, body: TBody) {
    super(`API request failed with status ${status}`)
    this.name = 'ApiError'
    this.status = status
    this.body = body
  }
}

function basePath(): string {
  return (window.__MLBOARD_BASE__ ?? '').replace(/\/+$/, '')
}

async function parseBody(response: Response): Promise<unknown> {
  if (response.status === 204) return undefined
  const text = await response.text()
  if (!text) return undefined
  const contentType = response.headers.get('content-type') ?? ''
  return contentType.includes('application/json') ? JSON.parse(text) : text
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${basePath()}${url}`, {
    credentials: 'same-origin',
    ...options,
  })
  const body = await parseBody(response)
  if (!response.ok) throw new ApiError(response.status, body)
  return body as T
}

// orval uses these to type errors and request bodies in the generated hooks.
export type ErrorType<TBody> = ApiError<TBody>
export type BodyType<TBody> = TBody

export default apiFetch
