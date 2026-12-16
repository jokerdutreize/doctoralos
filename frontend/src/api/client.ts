/**
 * Centralized API client.
 * All requests automatically include the Bearer token when one is set.
 * On 401 the token is cleared and a custom DOM event fires so AuthContext
 * can log the user out without the API module depending on React.
 */

// VITE_API_BASE_URL takes precedence if set explicitly. Otherwise VITE_API_HOST
// (just the bare hostname, e.g. from Render's inter-service `fromService: host`)
// is used to build the full URL — avoids hardcoding a guessed service hostname
// that may get auto-suffixed at deploy time.
export const BASE = import.meta.env.VITE_API_BASE_URL
  ?? (import.meta.env.VITE_API_HOST ? `https://${import.meta.env.VITE_API_HOST}/api` : 'http://localhost:8000/api')

let _token: string | null = null

export const tokenStore = {
  set(t: string | null) { _token = t },
  get(): string | null   { return _token },
}

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json', ...extra }
  if (_token) h['Authorization'] = `Bearer ${_token}`
  return h
}

/**
 * Error thrown for non-2xx responses. `fields` carries DRF per-field
 * validation messages so forms can show them next to the right input.
 */
export class ApiError extends Error {
  status: number
  fields: Record<string, string>

  constructor(status: number, body: unknown) {
    const fields: Record<string, string> = {}
    let detail: string | undefined
    if (Array.isArray(body)) {
      detail = body.map(String).join(' ')
    } else if (body && typeof body === 'object') {
      for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
        const text = Array.isArray(v) ? v.map(String).join(' ') : typeof v === 'string' ? v : JSON.stringify(v)
        if (k === 'detail' || k === 'non_field_errors') detail = text
        else fields[k] = text
      }
    }
    const first = Object.entries(fields)[0]
    super(
      detail
      ?? (first ? `${first[0].replace(/_/g, ' ')}: ${first[1]}` : undefined)
      ?? (status === 403 ? 'You do not have permission to perform this action.'
        : status === 404 ? 'Not found, or you do not have access to it.'
        : `API error ${status}`),
    )
    this.status = status
    this.fields = fields
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = authHeaders(options.headers as Record<string, string> ?? {})
  const r = await fetch(`${BASE}${path}`, { ...options, headers })

  if (r.status === 401) {
    _token = null
    window.dispatchEvent(new Event('dtl:unauthorized'))
    throw new Error('Session expired. Please log in again.')
  }

  if (!r.ok) {
    const body = await r.json().catch(() => ({}))
    throw new ApiError(r.status, body)
  }

  if (r.status === 204) return undefined as T
  return r.json() as Promise<T>
}
