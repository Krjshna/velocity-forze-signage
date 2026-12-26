import type { FastifyInstance } from 'fastify'
import { all, get, run } from '../db.ts'
import {
  HttpError, uuid, nowIso, hashPassword, verifyPassword, randomToken, sha256hex, rateLimit, clientIp,
  requireString, optionalString, isValidEmail, isValidTimezone, base32Encode, verifyTotp,
} from '../util.ts'
import crypto from 'node:crypto'
import {
  requireAuth, requireOrg, requirePermission, createSession, destroySession, resolveAuth, audit, notify,
  scopedLocationIds, type AuthContext,
} from '../auth.ts'
import { ROLE_PRESETS, ROLE_KEYS, permissionsForRole } from '../../../../packages/shared/src/index.ts'

function publicUser(u: any) {
  return { id: u.id, email: u.email, name: u.name, mfaEnabled: !!u.mfa_enabled }
}

function membershipsFor(ctx: AuthContext) {
  return ((ctx as any).memberships || []).map((m: any) => ({
    id: m.id, orgId: m.org_id, orgName: m.org_name, role: m.role, roleLabel: ROLE_PRESETS[m.role]?.label || m.role,
    locationIds: m.location_ids_json ? JSON.parse(m.location_ids_json) : null,
    currency: m.currency, timezone: m.timezone,
  }))
}

export default async function accountRoutes(app: FastifyInstance) {
  // ---------- Auth ----------
  app.post('/api/v1/auth/signup', async (req, reply) => {
    const b = req.body as any
    rateLimit(`signup:${clientIp(req)}`, 10, 3600_000)
    const name = requireString(b?.name, 'Name', 120)
    const email = requireString(b?.email, 'Email', 200).toLowerCase()
    if (!isValidEmail(email)) throw new HttpError(422, 'VALIDATION_ERROR', 'Enter a valid email address.', { field: 'email' })
    const password = String(b?.password || '')
    if (password.length < 8) throw new HttpError(422, 'VALIDATION_ERROR', 'Password must be at least 8 characters.', { field: 'password' })
    const orgName = requireString(b?.orgName, 'Business name', 160)
    const locationName = optionalString(b?.locationName, 160) || orgName
    const timezone = optionalString(b?.timezone, 80) || 'Asia/Kolkata'
    if (!isValidTimezone(timezone)) throw new HttpError(422, 'VALIDATION_ERROR', 'Invalid timezone.', { field: 'timezone' })
    const currency = (optionalString(b?.currency, 8) || 'INR').toUpperCase()
    if (!['INR', 'USD', 'AED', 'GBP'].includes(currency)) throw new HttpError(422, 'VALIDATION_ERROR', 'Unsupported currency.', { field: 'currency' })
    if (get('SELECT id FROM users WHERE email = ?', email)) throw new HttpError(409, 'EMAIL_IN_USE', 'An account with this email already exists. Sign in instead.')
    const userId = uuid(); const orgId = uuid(); const locationId = uuid(); const membershipId = uuid(); const now = nowIso()
    run('INSERT INTO users (id, email, password_hash, name, status, created_at) VALUES (?,?,?,?,?,?)', userId, email, hashPassword(password), name, 'active', now)
    run('INSERT INTO organisations (id, name, country, currency, timezone, settings_json, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)',
      orgId, orgName, optionalString(b?.country, 80) || 'India', currency, timezone, '{}', userId, now)
    run('INSERT INTO locations (id, org_id, name, address, timezone, operation_model, status, created_at) VALUES (?,?,?,?,?,?,?,?)',
      locationId, orgId, locationName, optionalString(b?.address, 300), timezone, 'Independent', 'active', now)
    run('INSERT INTO memberships (id, org_id, user_id, role, location_ids_json, status, created_at) VALUES (?,?,?,?,?,?,?)',
      membershipId, orgId, userId, 'owner', null, 'active', now)
    const session = createSession(reply, userId)
    audit(orgId, 'user', userId, 'org.created', 'organisation', orgId, 'Organisation and first outlet created.', { orgName, locationName })
    return reply.send({ ok: true, csrfToken: session.csrfToken, activeOrgId: orgId, userId })
  })

  app.post('/api/v1/auth/signin', async (req, reply) => {
    const b = req.body as any
    const email = requireString(b?.email, 'Email', 200).toLowerCase()
    rateLimit(`signin:${email}`, 10, 300_000)
    rateLimit(`signin-ip:${clientIp(req)}`, 30, 300_000)
    const user = get('SELECT * FROM users WHERE email = ?', email)
    const valid = user && verifyPassword(String(b?.password || ''), user.password_hash)
    if (!user || !valid) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.')
    if (user.status !== 'active') throw new HttpError(403, 'ACCOUNT_DISABLED', 'This account is disabled.')
    if (user.mfa_enabled) {
      const code = String(b?.code || '').trim()
      if (!code) throw new HttpError(401, 'MFA_REQUIRED', 'Enter the 6-digit code from your authenticator app.')
      if (!consumeMfaCode(user, code)) throw new HttpError(401, 'INVALID_MFA_CODE', 'That code is not valid. Try again.')
    }
    run('UPDATE users SET last_login = ? WHERE id = ?', nowIso(), user.id)
    const session = createSession(reply, user.id)
    audit(null, 'user', user.id, 'auth.signed_in', 'user', user.id, 'User signed in.')
    return reply.send({ ok: true, csrfToken: session.csrfToken })
  })

  app.post('/api/v1/auth/signout', async (req, reply) => {
    const ctx = resolveAuth(req, false)
    if (ctx) { destroySession(reply, ctx.sessionId) }
    return reply.send({ ok: true })
  })

  app.get('/api/v1/me', async (req) => {
    const ctx = requireAuth(req)
    const org = ctx.orgId ? get('SELECT id, name, currency, timezone, country, settings_json FROM organisations WHERE id = ?', ctx.orgId) : null
    const locations = ctx.orgId && ctx.locationIds ? all('SELECT * FROM locations WHERE org_id = ? AND status = ?', ctx.orgId, 'active').filter((l: any) => ctx.locationIds!.includes(l.id)) : (ctx.orgId ? all('SELECT * FROM locations WHERE org_id = ? AND status = ? ORDER BY created_at', ctx.orgId, 'active') : [])
    return {
      user: publicUser(ctx.user),
      csrfToken: ctx.csrfToken,
      activeOrgId: ctx.orgId,
      role: ctx.role,
      roleLabel: ctx.role ? ROLE_PRESETS[ctx.role]?.label || ctx.role : null,
      permissions: ctx.permissions,
      locationIds: ctx.locationIds,
      org: org ? { id: org.id, name: org.name, currency: org.currency, timezone: org.timezone, country: org.country } : null,
      settings: org ? JSON.parse(org.settings_json || '{}') : {},
      locations: locations.map((l: any) => ({ id: l.id, name: l.name, address: l.address, timezone: l.timezone, operationModel: l.operation_model })),
      memberships: membershipsFor(ctx),
      roles: ROLE_KEYS.map((k) => ({ key: k, label: ROLE_PRESETS[k].label, description: ROLE_PRESETS[k].description })),
    }
  })

  app.patch('/api/v1/me', async (req) => {
    const ctx = requireAuth(req)
    const b = req.body as any
    const name = requireString(b?.name, 'Name', 120)
    run('UPDATE users SET name = ? WHERE id = ?', name, ctx.userId)
    return { ok: true }
  })

  app.post('/api/v1/auth/change-password', async (req) => {
    const ctx = requireAuth(req)
    const b = req.body as any
    const user = get('SELECT * FROM users WHERE id = ?', ctx.userId) as any
    if (!verifyPassword(String(b?.currentPassword || ''), user.password_hash)) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect.')
    const next = String(b?.newPassword || '')
    if (next.length < 8) throw new HttpError(422, 'VALIDATION_ERROR', 'New password must be at least 8 characters.', { field: 'newPassword' })
    run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(next), ctx.userId)
    run('DELETE FROM sessions WHERE user_id = ? AND id != ?', ctx.userId, ctx.sessionId)
    audit(ctx.orgId, 'user', ctx.userId, 'auth.password_changed', 'user', ctx.userId, 'Password changed.')
    return { ok: true }
  })

  // ---------- MFA ----------
  app.post('/api/v1/auth/mfa/setup', async (req) => {
    const ctx = requireAuth(req)
    const user = get('SELECT * FROM users WHERE id = ?', ctx.userId) as any
    if (user.mfa_enabled) throw new HttpError(409, 'MFA_ALREADY_ENABLED', 'Two-factor authentication is already enabled.')
    const secret = base32Encode(crypto.randomBytes(20))
    const codes: string[] = []
    for (let i = 0; i < 8; i++) codes.push(crypto.randomBytes(5).toString('hex').match(/.{1,2}/g)!.join('-'))
    run('UPDATE users SET mfa_secret = ?, recovery_hashes = ? WHERE id = ?', secret, JSON.stringify(codes.map((c) => sha256hex(c))), ctx.userId)
    const label = encodeURIComponent(`Velocity Forze:${ctx.user.email}`)
    return {
      secret,
      otpauthUri: `otpauth://totp/${label}?secret=${secret}&issuer=Velocity%20Forze&digits=6&period=30`,
      recoveryCodes: codes,
    }
  })

  app.post('/api/v1/auth/mfa/enable', async (req) => {
    const ctx = requireAuth(req)
    const user = get('SELECT * FROM users WHERE id = ?', ctx.userId) as any
    if (!user.mfa_secret) throw new HttpError(409, 'MFA_NOT_SETUP', 'Start MFA setup first.')
    if (!verifyTotp(user.mfa_secret, String((req.body as any)?.code || ''))) throw new HttpError(422, 'INVALID_MFA_CODE', 'That code is not valid. Check your authenticator app and try again.')
    run('UPDATE users SET mfa_enabled = 1 WHERE id = ?', ctx.userId)
    audit(ctx.orgId, 'user', ctx.userId, 'auth.mfa_enabled', 'user', ctx.userId, 'Two-factor authentication enabled.')
    return { ok: true }
  })

  app.post('/api/v1/auth/mfa/disable', async (req) => {
    const ctx = requireAuth(req)
    const user = get('SELECT * FROM users WHERE id = ?', ctx.userId) as any
    if (!user.mfa_enabled) return { ok: true }
    if (!consumeMfaCode(user, String((req.body as any)?.code || ''))) throw new HttpError(422, 'INVALID_MFA_CODE', 'That code is not valid.')
    run('UPDATE users SET mfa_enabled = 0, mfa_secret = NULL, recovery_hashes = ? WHERE id = ?', '[]', ctx.userId)
    audit(ctx.orgId, 'user', ctx.userId, 'auth.mfa_disabled', 'user', ctx.userId, 'Two-factor authentication disabled.')
    return { ok: true }
  })

  // ---------- Invitations ----------
  app.get('/api/v1/invites/:token', async (req) => {
    const { token } = req.params as any
    const inv = get('SELECT * FROM invitations WHERE token_hash = ?', sha256hex(token))
    if (!inv) throw new HttpError(404, 'INVITE_NOT_FOUND', 'This invitation link is not valid.')
    const org = get('SELECT name FROM organisations WHERE id = ?', inv.org_id)
    const existing = get('SELECT id FROM users WHERE email = ?', inv.email)
    const expired = inv.expires_at < nowIso() || inv.status !== 'pending'
    return { email: inv.email, orgName: org?.name || '', role: inv.role, roleLabel: ROLE_PRESETS[inv.role]?.label || inv.role, expired, accountExists: !!existing }
  })

  app.post('/api/v1/invites/:token/accept', async (req, reply) => {
    const { token } = req.params as any
    const b = req.body as any
    const inv = get('SELECT * FROM invitations WHERE token_hash = ?', sha256hex(token))
    if (!inv) throw new HttpError(404, 'INVITE_NOT_FOUND', 'This invitation link is not valid.')
    if (inv.status !== 'pending') throw new HttpError(409, 'INVITE_USED', 'This invitation was already used or cancelled.')
    if (inv.expires_at < nowIso()) throw new HttpError(410, 'INVITE_EXPIRED', 'This invitation has expired. Ask the owner for a new one.')
    const ctx = resolveAuth(req, false)
    let userId: string
    if (ctx) {
      if (ctx.user.email.toLowerCase() !== inv.email.toLowerCase()) throw new HttpError(403, 'EMAIL_MISMATCH', 'This invitation is for a different email address.')
      userId = ctx.userId
    } else {
      const existing = get('SELECT * FROM users WHERE email = ?', inv.email)
      if (existing) throw new HttpError(409, 'ACCOUNT_EXISTS', 'An account already exists for this email. Sign in first, then open the invitation link again.')
      const name = requireString(b?.name, 'Name', 120)
      const password = String(b?.password || '')
      if (password.length < 8) throw new HttpError(422, 'VALIDATION_ERROR', 'Password must be at least 8 characters.', { field: 'password' })
      userId = uuid()
      run('INSERT INTO users (id, email, password_hash, name, status, created_at) VALUES (?,?,?,?,?,?)', userId, inv.email.toLowerCase(), hashPassword(password), name, 'active', nowIso())
      createSession(reply, userId)
    }
    if (get('SELECT id FROM memberships WHERE org_id = ? AND user_id = ?', inv.org_id, userId)) {
      run('UPDATE memberships SET status = ?, role = ?, location_ids_json = ? WHERE org_id = ? AND user_id = ?', 'active', inv.role, inv.location_ids_json, inv.org_id, userId)
    } else {
      run('INSERT INTO memberships (id, org_id, user_id, role, location_ids_json, status, created_at) VALUES (?,?,?,?,?,?,?)',
        uuid(), inv.org_id, userId, inv.role, inv.location_ids_json, 'active', nowIso())
    }
    run("UPDATE invitations SET status = 'accepted' WHERE id = ?", inv.id)
    audit(inv.org_id, 'user', userId, 'member.joined', 'membership', userId, `Invitation accepted as ${inv.role}.`)
    notifyRoleSafe(inv.org_id, ['owner'], 'member', 'New team member', `${inv.email} joined as ${ROLE_PRESETS[inv.role]?.label || inv.role}.`, '/app/team', userId)
    return reply.send({ ok: true, orgId: inv.org_id })
  })

  // ---------- Members / Team ----------
  app.get('/api/v1/members', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'members.read')
    const rows = all(
      `SELECT m.*, u.name AS user_name, u.email AS user_email, u.last_login, u.mfa_enabled
         FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? ORDER BY m.created_at`, o.orgId)
    return {
      members: rows.map((m: any) => ({
        id: m.id, userId: m.user_id, name: m.user_name, email: m.user_email, role: m.role,
        roleLabel: ROLE_PRESETS[m.role]?.label || m.role,
        locationIds: m.location_ids_json ? JSON.parse(m.location_ids_json) : null,
        status: m.status, mfaEnabled: !!m.mfa_enabled, lastLogin: m.last_login, createdAt: m.created_at,
      })),
      invitations: all("SELECT * FROM invitations WHERE org_id = ? AND status = 'pending' ORDER BY created_at DESC", o.orgId).map((i: any) => ({
        id: i.id, email: i.email, role: i.role, roleLabel: ROLE_PRESETS[i.role]?.label || i.role,
        locationIds: i.location_ids_json ? JSON.parse(i.location_ids_json) : null, expiresAt: i.expires_at, createdAt: i.created_at,
      })),
      roles: ROLE_KEYS.map((k) => ({ key: k, label: ROLE_PRESETS[k].label, description: ROLE_PRESETS[k].description, permissions: permissionsForRole(k) })),
    }
  })

  app.post('/api/v1/members/invite', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'members.manage')
    const b = req.body as any
    const email = requireString(b?.email, 'Email', 200).toLowerCase()
    if (!isValidEmail(email)) throw new HttpError(422, 'VALIDATION_ERROR', 'Enter a valid email address.', { field: 'email' })
    const role = requireString(b?.role, 'Role', 40)
    if (!ROLE_KEYS.includes(role) || role === 'owner') throw new HttpError(422, 'VALIDATION_ERROR', 'Choose a valid role. Ownership transfer is a separate action.', { field: 'role' })
    if (get('SELECT id FROM users WHERE email = ?', email) && get('SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = ? AND m.org_id = ?', email, o.orgId)) {
      throw new HttpError(409, 'ALREADY_MEMBER', 'That person is already a member of this organisation.')
    }
    let locationIds: string[] | null = Array.isArray(b?.locationIds) && b.locationIds.length > 0 ? b.locationIds : null
    if (locationIds) {
      const validIds = all('SELECT id FROM locations WHERE org_id = ?', o.orgId).map((l: any) => l.id)
      locationIds = locationIds.filter((id: string) => validIds.includes(id))
      if (locationIds.length === 0) throw new HttpError(422, 'VALIDATION_ERROR', 'Select at least one valid outlet.')
      if (o.locationIds && locationIds.some((id: string) => !o.locationIds!.includes(id))) throw new HttpError(403, 'OUT_OF_SCOPE', 'You cannot invite someone to an outlet outside your scope.')
    }
    const token = randomToken(32)
    const id = uuid()
    run('INSERT INTO invitations (id, org_id, email, role, location_ids_json, token_hash, invited_by, expires_at, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      id, o.orgId, email, role, locationIds ? JSON.stringify(locationIds) : null, sha256hex(token), ctx.userId, new Date(Date.now() + 7 * 86400000).toISOString(), 'pending', nowIso())
    audit(o.orgId, 'user', ctx.userId, 'member.invited', 'invitation', id, `Invited ${email} as ${role}.`, { email, role, locationIds })
    return { ok: true, id, invitePath: `/app/invite/${token}`, token, expiresInDays: 7, note: 'Email delivery is not configured in this deployment. Copy the invitation link and send it to the invitee.' }
  })

  app.patch('/api/v1/members/:id', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'members.manage')
    const { id } = req.params as any
    const b = req.body as any
    const target = get('SELECT * FROM memberships WHERE id = ? AND org_id = ?', id, o.orgId)
    if (!target) throw new HttpError(404, 'NOT_FOUND', 'Member not found.')
    if (target.role === 'owner' && (b.role && b.role !== 'owner' || b.status === 'disabled')) {
      const owners = all("SELECT id FROM memberships WHERE org_id = ? AND role = 'owner' AND status = 'active'", o.orgId)
      if (owners.length <= 1) throw new HttpError(409, 'LAST_OWNER', 'The organisation must keep at least one active owner.')
      if (!ctx.role || (ctx.role !== 'owner' && target.user_id === ctx.userId)) throw new HttpError(403, 'FORBIDDEN', 'Only an owner can change owner access.')
    }
    if (b.role !== undefined) {
      const role = String(b.role)
      if (!ROLE_KEYS.includes(role) || role === 'owner') throw new HttpError(422, 'VALIDATION_ERROR', 'Choose a valid role.')
      if (target.role === 'owner' || !ctx.role || ctx.role !== 'owner') { /* only owners manage owner-adjacent roles */ }
      if (target.role === 'owner' && ctx.role !== 'owner') throw new HttpError(403, 'FORBIDDEN', 'Only an owner can change this member.')
      run('UPDATE memberships SET role = ? WHERE id = ?', role, id)
      audit(o.orgId, 'user', ctx.userId, 'member.role_changed', 'membership', id, `Role changed to ${role}.`, { from: target.role, to: role })
    }
    if (b.locationIds !== undefined) {
      const locs = Array.isArray(b.locationIds) && b.locationIds.length > 0 ? b.locationIds : null
      run('UPDATE memberships SET location_ids_json = ? WHERE id = ?', locs ? JSON.stringify(locs) : null, id)
      audit(o.orgId, 'user', ctx.userId, 'member.scope_changed', 'membership', id, 'Outlet scope updated.', { locationIds: locs })
    }
    if (b.status !== undefined) {
      if (!['active', 'disabled'].includes(b.status)) throw new HttpError(422, 'VALIDATION_ERROR', 'Invalid status.')
      if (target.user_id === ctx.userId && b.status === 'disabled') throw new HttpError(409, 'SELF_DISABLE', 'You cannot disable your own access.')
      run('UPDATE memberships SET status = ? WHERE id = ?', b.status, id)
      audit(o.orgId, 'user', ctx.userId, 'member.status_changed', 'membership', id, `Member ${b.status}.`, { status: b.status })
    }
    return { ok: true }
  })

  app.delete('/api/v1/members/:id', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'members.manage')
    const { id } = req.params as any
    const target = get('SELECT * FROM memberships WHERE id = ? AND org_id = ?', id, o.orgId)
    if (!target) throw new HttpError(404, 'NOT_FOUND', 'Member not found.')
    if (target.role === 'owner') {
      const owners = all("SELECT id FROM memberships WHERE org_id = ? AND role = 'owner' AND status = 'active'", o.orgId)
      if (owners.length <= 1) throw new HttpError(409, 'LAST_OWNER', 'The organisation must keep at least one active owner.')
      if (ctx.role !== 'owner') throw new HttpError(403, 'FORBIDDEN', 'Only an owner can remove an owner.')
    }
    run('DELETE FROM memberships WHERE id = ?', id)
    audit(o.orgId, 'user', ctx.userId, 'member.removed', 'membership', id, `Removed ${target.user_id}.`)
    return { ok: true }
  })

  app.get('/api/v1/invitations', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'members.read')
    return { invitations: all("SELECT id, email, role, location_ids_json, expires_at, status, created_at FROM invitations WHERE org_id = ? ORDER BY created_at DESC LIMIT 50", o.orgId) }
  })

  // ---------- Locations ----------
  app.get('/api/v1/locations', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'locations.read')
    const rows = all('SELECT * FROM locations WHERE org_id = ? ORDER BY created_at', o.orgId)
    return {
      locations: rows.map((l: any) => ({
        id: l.id, name: l.name, address: l.address, timezone: l.timezone, operationModel: l.operation_model, status: l.status,
        screenCount: get("SELECT COUNT(*) AS c FROM screens WHERE location_id = ? AND status = 'active'", l.id)?.c || 0,
      })),
    }
  })

  app.post('/api/v1/locations', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'locations.manage')
    const b = req.body as any
    const name = requireString(b?.name, 'Outlet name', 160)
    const tz = optionalString(b?.timezone, 80) || get('SELECT timezone FROM organisations WHERE id = ?', o.orgId)?.timezone || 'Asia/Kolkata'
    if (!isValidTimezone(tz)) throw new HttpError(422, 'VALIDATION_ERROR', 'Invalid timezone.', { field: 'timezone' })
    const model = optionalString(b?.operationModel, 40) || 'Independent'
    if (!['COCO', 'FOCO', 'FOFO', 'Independent'].includes(model)) throw new HttpError(422, 'VALIDATION_ERROR', 'Invalid operation model.', { field: 'operationModel' })
    const id = uuid()
    run('INSERT INTO locations (id, org_id, name, address, timezone, operation_model, status, created_at) VALUES (?,?,?,?,?,?,?,?)',
      id, o.orgId, name, optionalString(b?.address, 300), tz, model, 'active', nowIso())
    audit(o.orgId, 'user', ctx.userId, 'location.created', 'location', id, `Outlet "${name}" created.`)
    return { id }
  })

  app.patch('/api/v1/locations/:id', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'locations.manage')
    const { id } = req.params as any
    const loc = get('SELECT * FROM locations WHERE id = ? AND org_id = ?', id, o.orgId)
    if (!loc) throw new HttpError(404, 'NOT_FOUND', 'Outlet not found.')
    const b = req.body as any
    const name = b.name !== undefined ? requireString(b.name, 'Outlet name', 160) : loc.name
    const address = b.address !== undefined ? optionalString(b.address, 300) : loc.address
    const tz = b.timezone !== undefined ? String(b.timezone) : loc.timezone
    if (!isValidTimezone(tz || '')) throw new HttpError(422, 'VALIDATION_ERROR', 'Invalid timezone.', { field: 'timezone' })
    const model = b.operationModel !== undefined ? String(b.operationModel) : loc.operation_model
    if (!['COCO', 'FOCO', 'FOFO', 'Independent'].includes(model)) throw new HttpError(422, 'VALIDATION_ERROR', 'Invalid operation model.', { field: 'operationModel' })
    run('UPDATE locations SET name = ?, address = ?, timezone = ?, operation_model = ? WHERE id = ?', name, address, tz, model, id)
    audit(o.orgId, 'user', ctx.userId, 'location.updated', 'location', id, `Outlet "${name}" updated.`)
    return { ok: true }
  })

  // ---------- Organisation settings ----------
  app.patch('/api/v1/org', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'org.update')
    const b = req.body as any
    const org = get('SELECT * FROM organisations WHERE id = ?', o.orgId)!
    const name = b.name !== undefined ? requireString(b.name, 'Business name', 160) : org.name
    const tz = b.timezone !== undefined ? String(b.timezone) : org.timezone
    if (!isValidTimezone(tz)) throw new HttpError(422, 'VALIDATION_ERROR', 'Invalid timezone.', { field: 'timezone' })
    const currency = b.currency !== undefined ? String(b.currency).toUpperCase() : org.currency
    if (!['INR', 'USD', 'AED', 'GBP'].includes(currency)) throw new HttpError(422, 'VALIDATION_ERROR', 'Unsupported currency.', { field: 'currency' })
    const settings = { ...JSON.parse(org.settings_json || '{}'), ...(b.settings && typeof b.settings === 'object' ? b.settings : {}) }
    const num = (v: any, min: number, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
    if (settings.offlineThresholdSeconds !== undefined && !num(settings.offlineThresholdSeconds, 20, 3600)) throw new HttpError(422, 'VALIDATION_ERROR', 'Offline threshold must be between 20 and 3600 seconds.')
    if (settings.offlineAlertMinutes !== undefined && !num(settings.offlineAlertMinutes, 1, 1440)) throw new HttpError(422, 'VALIDATION_ERROR', 'Offline alert delay must be between 1 and 1440 minutes.')
    if (settings.mediaQuotaBytes !== undefined && !num(settings.mediaQuotaBytes, 1024 * 1024, 10 * 1024 ** 4)) throw new HttpError(422, 'VALIDATION_ERROR', 'Invalid media quota.')
    if (settings.ownerMfaRequired !== undefined) settings.ownerMfaRequired = !!settings.ownerMfaRequired
    if (settings.allowStaffAvailability !== undefined) settings.allowStaffAvailability = !!settings.allowStaffAvailability
    run('UPDATE organisations SET name = ?, timezone = ?, currency = ?, settings_json = ? WHERE id = ?', name, tz, currency, JSON.stringify(settings), o.orgId)
    audit(o.orgId, 'user', ctx.userId, 'org.updated', 'organisation', o.orgId, 'Organisation settings updated.', { settings })
    return { ok: true }
  })

  // ---------- Notifications ----------
  app.get('/api/v1/notifications', async (req) => {
    const ctx = requireAuth(req)
    const o = requireOrg(ctx)
    const rows = all('SELECT * FROM notifications WHERE user_id = ? AND org_id = ? ORDER BY created_at DESC LIMIT 60', ctx.userId, o.orgId)
    return {
      notifications: rows.map((n: any) => ({ id: n.id, type: n.type, title: n.title, body: n.body, link: n.link, readAt: n.read_at, createdAt: n.created_at })),
      unread: rows.filter((n: any) => !n.read_at).length,
    }
  })
  app.get('/api/v1/notifications/unread-count', async (req) => {
    const ctx = requireAuth(req)
    const o = requireOrg(ctx)
    return { unread: get('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND org_id = ? AND read_at IS NULL', ctx.userId, o.orgId)?.c || 0 }
  })
  app.post('/api/v1/notifications/:id/read', async (req) => {
    const ctx = requireAuth(req)
    const o = requireOrg(ctx)
    run('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND org_id = ?', nowIso(), (req.params as any).id, ctx.userId, o.orgId)
    return { ok: true }
  })
  app.post('/api/v1/notifications/read-all', async (req) => {
    const ctx = requireAuth(req)
    const o = requireOrg(ctx)
    run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND org_id = ? AND read_at IS NULL', nowIso(), ctx.userId, o.orgId)
    return { ok: true }
  })
}

function consumeMfaCode(user: any, code: string): boolean {
  const clean = String(code || '').trim()
  if (verifyTotp(user.mfa_secret, clean)) return true
  const hashes: string[] = JSON.parse(user.recovery_hashes || '[]')
  const h = sha256hex(clean.toLowerCase())
  const idx = hashes.indexOf(h)
  if (idx >= 0) {
    hashes.splice(idx, 1)
    run('UPDATE users SET recovery_hashes = ? WHERE id = ?', JSON.stringify(hashes), user.id)
    return true
  }
  return false
}

function notifyRoleSafe(orgId: string, roles: string[], type: string, title: string, body: string, link?: string, exceptUserId?: string) {
  const rows = all(`SELECT user_id FROM memberships WHERE org_id = ? AND status = 'active' AND role IN (${roles.map(() => '?').join(',')})`, orgId, ...roles)
  for (const r of rows) if (r.user_id !== exceptUserId) notify(orgId, r.user_id, type, title, body, link)
}
