let csrfToken = ''
let orgHeader = ''

export function setCsrfToken(token: string) { csrfToken = token }
export function setOrgHeader(id: string) { orgHeader = id }
export function getCsrfToken() { return csrfToken }

export class ApiError extends Error {
  code: string
  status: number
  details: any
  constructor(status: number, code: string, message: string, details?: any) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

type Opts = { method?: string; body?: any; form?: FormData; headers?: Record<string, string> }

export async function api<T = any>(path: string, opts: Opts = {}): Promise<T> {
  const method = opts.method || (opts.body !== undefined || opts.form ? 'POST' : 'GET')
  const headers: Record<string, string> = { ...(opts.headers || {}) }
  if (csrfToken && method !== 'GET') headers['X-CSRF-Token'] = csrfToken
  if (orgHeader) headers['X-Org-Id'] = orgHeader
  let body: any
  if (opts.form) body = opts.form
  else if (opts.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.body) }
  let res: Response
  try {
    res = await fetch('/api/v1' + path, { method, headers, body, credentials: 'same-origin' })
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Network unavailable. Check your connection and try again.')
  }
  const text = await res.text()
  let data: any = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (!res.ok) {
    const err = data?.error || {}
    if (res.status === 401 && (err.code === 'UNAUTHENTICATED' || err.code === 'SESSION_EXPIRED') && !path.startsWith('/auth/')) {
      window.dispatchEvent(new Event('vf:unauthorized'))
    }
    throw new ApiError(res.status, err.code || 'REQUEST_FAILED', err.message || `Request failed (${res.status}).`, err.details)
  }
  return data as T
}

export function fmtBytes(n: number | null | undefined): string {
  if (n == null) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`
  return `${(n / 1073741824).toFixed(2)} GB`
}

export function fmtDuration(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  return `${Math.floor(s / 60)}m ${s % 60}s`
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return 'Never'
  const diff = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))
  if (diff < 5) return 'just now'
  if (diff < 60) return `${diff}s ago`
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  return new Date(iso).toLocaleDateString()
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return d.toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export function dateKeyLocal(d = new Date()): string {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}
