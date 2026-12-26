import type { FastifyRequest, FastifyReply } from 'fastify'
import { get, all, run } from './db.ts'
import { HttpError, uuid, nowIso, randomToken, sha256hex, safeEqual } from './util.ts'
import { can, permissionsForRole, type Permission } from '../../../packages/shared/src/index.ts'

export const SESSION_COOKIE = 'vf_session'
const SESSION_DAYS = 7

export type AuthContext = {
  userId: string
  user: any
  sessionId: string
  csrfToken: string
  orgId: string | null
  membership: any | null
  role: string | null
  locationIds: string[] | null // null = all locations in org
  permissions: Permission[]
}

export function cookieOptions(maxAgeSeconds?: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.VF_COOKIE_SECURE === 'true',
    path: '/',
    ...(maxAgeSeconds ? { maxAge: maxAgeSeconds } : {}),
  }
}

export function createSession(res: FastifyReply, userId: string): { sessionId: string; csrfToken: string } {
  const sessionId = randomToken(32)
  const csrfToken = randomToken(24)
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString()
  run('INSERT INTO sessions (id, user_id, csrf_token, expires_at, created_at) VALUES (?,?,?,?,?)', sessionId, userId, csrfToken, expires, nowIso())
  res.setCookie(SESSION_COOKIE, sessionId, cookieOptions(SESSION_DAYS * 86400))
  return { sessionId, csrfToken }
}

export function destroySession(res: FastifyReply, sessionId: string) {
  run('DELETE FROM sessions WHERE id = ?', sessionId)
  res.clearCookie(SESSION_COOKIE, cookieOptions())
}

/** Resolve session + active organisation header (X-Org-Id) into an AuthContext. */
export function resolveAuth(req: FastifyRequest, required = true): AuthContext | null {
  const sid = (req.cookies as any)?.vf_session
  if (!sid) {
    if (required) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.')
    return null
  }
  const session = get('SELECT * FROM sessions WHERE id = ?', sid)
  if (!session) {
    if (required) throw new HttpError(401, 'UNAUTHENTICATED', 'Your session has ended. Sign in again.')
    return null
  }
  if (session.expires_at < nowIso()) {
    run('DELETE FROM sessions WHERE id = ?', sid)
    if (required) throw new HttpError(401, 'SESSION_EXPIRED', 'Your session has expired. Sign in again.')
    return null
  }
  const user = get('SELECT id, email, name, status, mfa_enabled, created_at, last_login FROM users WHERE id = ?', session.user_id)
  if (!user || user.status !== 'active') {
    if (required) throw new HttpError(401, 'UNAUTHENTICATED', 'Account is not active.')
    return null
  }
  const memberships = all(
    `SELECT m.*, o.name AS org_name, o.currency, o.timezone, o.settings_json, o.country
       FROM memberships m JOIN organisations o ON o.id = m.org_id
      WHERE m.user_id = ? AND m.status = 'active' ORDER BY m.created_at`,
    user.id,
  )
  const headerOrg = String((req.headers as any)['x-org-id'] || '')
  const membership = memberships.find((m) => m.id === headerOrg || m.org_id === headerOrg) || memberships[0] || null
  const ctx: AuthContext = {
    userId: user.id,
    user,
    sessionId: sid,
    csrfToken: session.csrf_token,
    orgId: membership?.org_id ?? null,
    membership,
    role: membership?.role ?? null,
    locationIds: membership ? (membership.location_ids_json ? JSON.parse(membership.location_ids_json) : null) : null,
    permissions: membership ? permissionsForRole(membership.role) : [],
  }
  ;(ctx as any).memberships = memberships
  return ctx
}

export function requireAuth(req: FastifyRequest): AuthContext {
  const ctx = resolveAuth(req, true)!
  const method = req.method.toUpperCase()
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const headerToken = String((req.headers as any)['x-csrf-token'] || '')
    if (!headerToken || !safeEqual(headerToken, ctx.csrfToken)) {
      throw new HttpError(403, 'CSRF_FAILED', 'Security token missing or invalid. Reload the page.')
    }
    // Optional owner MFA gate when enforced through environment.
    if (process.env.VF_REQUIRE_OWNER_MFA === 'true' && ctx.role === 'owner' && !ctx.user.mfa_enabled && !req.url.startsWith('/api/v1/auth/')) {
      throw new HttpError(403, 'MFA_ENROLLMENT_REQUIRED', 'Enrol two-factor authentication before making changes.')
    }
  }
  return ctx
}

export function requireOrg(ctx: AuthContext): { orgId: string; role: string; locationIds: string[] | null; membership: any } {
  if (!ctx.orgId || !ctx.role || !ctx.membership) throw new HttpError(403, 'NO_ORGANISATION', 'You are not a member of any organisation.')
  return { orgId: ctx.orgId, role: ctx.role, locationIds: ctx.locationIds, membership: ctx.membership }
}

export function requirePermission(ctx: AuthContext, permission: Permission) {
  const o = requireOrg(ctx)
  if (!can(o.role, permission)) throw new HttpError(403, 'FORBIDDEN', `Your role (${o.role}) cannot perform this action (${permission}).`)
  return o
}

/** Location scope check. Returns true if the location is inside the member's scope. */
export function inLocationScope(auth: { role: string; locationIds: string[] | null }, locationId: string): boolean {
  if (auth.role === 'owner') return true
  if (!auth.locationIds) return true
  return auth.locationIds.includes(locationId)
}

export function assertLocationScope(ctx: AuthContext, locationId: string) {
  const o = requireOrg(ctx)
  if (!inLocationScope(o, locationId)) throw new HttpError(403, 'OUT_OF_SCOPE', 'That outlet is outside your assigned scope.')
  if (!get('SELECT id FROM locations WHERE id = ? AND org_id = ?', locationId, o.orgId)) {
    throw new HttpError(404, 'NOT_FOUND', 'Location not found.')
  }
}

export function scopedLocationIds(ctx: AuthContext): string[] | null {
  const o = requireOrg(ctx)
  if (o.role === 'owner' || !o.locationIds) return null
  return o.locationIds
}

export function audit(orgId: string | null, actorType: string, actorId: string | null, action: string, resourceType: string, resourceId: string | null, summary: string, meta: any = {}) {
  run(
    'INSERT INTO audit_events (id, org_id, actor_type, actor_id, action, resource_type, resource_id, summary, meta_json, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    uuid(), orgId, actorType, actorId, action, resourceType, resourceId, summary, JSON.stringify(meta), nowIso(),
  )
}

export function notify(orgId: string, userId: string, type: string, title: string, body: string, link?: string) {
  if (!userId) return
  run('INSERT INTO notifications (id, org_id, user_id, type, title, body, link, created_at) VALUES (?,?,?,?,?,?,?,?)',
    uuid(), orgId, userId, type, title, body, link || null, nowIso())
}

export function notifyRole(orgId: string, roles: string[], type: string, title: string, body: string, link?: string, exceptUserId?: string) {
  const rows = all(
    `SELECT user_id FROM memberships WHERE org_id = ? AND status = 'active' AND role IN (${roles.map(() => '?').join(',')})`,
    orgId, ...roles,
  )
  for (const r of rows) if (r.user_id !== exceptUserId) notify(orgId, r.user_id, type, title, body, link)
}

export function orgSettings(orgId: string): Record<string, any> {
  const org = get('SELECT settings_json FROM organisations WHERE id = ?', orgId)
  const defaults = {
    offlineThresholdSeconds: 90,
    offlineAlertMinutes: 3,
    mediaQuotaBytes: 5 * 1024 * 1024 * 1024,
    ownerMfaRequired: false,
    allowStaffAvailability: true,
    approvalReminderDays: 3,
    rejectedRetentionDays: 30,
  }
  return { ...defaults, ...(org ? JSON.parse(org.settings_json || '{}') : {}) }
}
