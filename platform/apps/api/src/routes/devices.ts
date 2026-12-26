import type { FastifyInstance, FastifyRequest } from 'fastify'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { all, get, run, tx, parseJson } from '../db.ts'
import { HttpError, uuid, nowIso, randomToken, randomPairCode, sha256hex, hmac, safeEqual, rateLimit, clientIp, requireString, optionalString } from '../util.ts'
import { requireAuth, requirePermission, requireOrg, audit, notify, orgSettings, inLocationScope, type AuthContext } from '../auth.ts'
import { STORAGE_DIR } from '../db.ts'
import {
  compileRelease, nextScreenGeneration, buildManifestForScreen, nextReleaseVersion, previewForManifest, screenStatus,
  type ScreenStatus,
} from '../release.ts'
import type { Manifest } from '../../../../packages/shared/src/index.ts'

function screenPreview(screen: any) {
  if (!screen.desired_generation) return null
  const t = get('SELECT manifest_json FROM release_targets WHERE screen_id = ? AND generation = ?', screen.id, screen.desired_generation)
  if (!t) return null
  const m = parseJson<Manifest | null>(t.manifest_json, null)
  return previewForManifest(m)
}

function deviceTokenFor(screenId: string): string {
  return `dt.${screenId}.${hmac(`device:${screenId}`)}`
}

function resolveDevice(req: FastifyRequest): any {
  const header = String(req.headers.authorization || '')
  const m = /^Bearer\s+(.+)$/i.exec(header)
  if (!m) throw new HttpError(401, 'DEVICE_UNAUTHORIZED', 'Device credential required.')
  const parts = m[1].split('.')
  if (parts.length !== 3 || parts[0] !== 'dt') throw new HttpError(401, 'DEVICE_UNAUTHORIZED', 'Invalid device credential.')
  const screenId = parts[1]
  if (!safeEqual(parts[2], hmac(`device:${screenId}`))) throw new HttpError(401, 'DEVICE_UNAUTHORIZED', 'Invalid device credential.')
  const screen = get("SELECT * FROM screens WHERE id = ? AND status = 'active'", screenId)
  if (!screen) throw new HttpError(401, 'DEVICE_UNPAIRED', 'This screen was unpaired or retired. Pair it again to continue.')
  return screen
}

function sendAssetFile(req: FastifyRequest, reply: any, asset: any) {
  const path = join(STORAGE_DIR, 'objects', asset.storage_key || '')
  if (!asset.storage_key || !existsSync(path)) throw new HttpError(404, 'FILE_MISSING', 'Stored file is missing.')
  const size = statSync(path).size
  reply.header('Content-Type', asset.mime || 'application/octet-stream')
  reply.header('Accept-Ranges', 'bytes')
  reply.header('Cache-Control', 'private, no-store')
  reply.header('X-Content-Type-Options', 'nosniff')
  const range = req.headers.range
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (m) {
      const start = m[1] ? Number(m[1]) : 0
      const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
      if (start > end || start >= size) { reply.code(416).header('Content-Range', `bytes */${size}`); return reply.send() }
      reply.code(206).header('Content-Range', `bytes ${start}-${end}/${size}`).header('Content-Length', end - start + 1)
      return reply.send(createReadStream(path, { start, end }))
    }
  }
  reply.header('Content-Length', size)
  return reply.send(createReadStream(path))
}

function resolveAlert(orgId: string, screenId: string, type: string, resolution: string) {
  const open = all("SELECT id, dedup_key FROM alerts WHERE org_id = ? AND screen_id = ? AND type = ? AND state != 'resolved'", orgId, screenId, type)
  for (const a of open) run("UPDATE alerts SET state = 'resolved', last_at = ? WHERE id = ?", nowIso(), a.id)
  if (open.length > 0) audit(orgId, 'system', null, 'alert.resolved', 'screen', screenId, resolution)
}

export default async function deviceRoutes(app: FastifyInstance) {
  // ================= Dashboard: screens =================
  app.get('/api/v1/screens', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'devices.read')
    const q = req.query as any
    const settings = orgSettings(o.orgId)
    const rows = all("SELECT * FROM screens WHERE org_id = ? AND status = 'active' ORDER BY created_at DESC", o.orgId)
      .filter((s: any) => inLocationScope(o, s.location_id))
    const locations = new Map(all('SELECT id, name FROM locations WHERE org_id = ?', o.orgId).map((l: any) => [l.id, l.name]))
    const search = String(q.search || '').toLowerCase()
    const filter = String(q.status || '')
    const locationFilter = String(q.locationId || '')
    const list = rows.map((s: any) => {
      const st: ScreenStatus = screenStatus(s, settings)
      return {
        id: s.id, name: s.name, locationId: s.location_id, locationName: locations.get(s.location_id) || '—',
        orientation: s.orientation, platform: s.platform, appVersion: s.app_version, model: s.model, state: s.state,
        desiredGeneration: s.desired_generation, appliedGeneration: s.applied_generation,
        defaultPlaylistId: s.default_playlist_id,
        defaultPlaylistName: s.default_playlist_id ? get('SELECT name FROM playlists WHERE id = ?', s.default_playlist_id)?.name || null : null,
        currentItem: s.current_item_json ? parseJson(s.current_item_json, null) : null,
        activeSource: s.active_source, lastSeenAt: s.last_seen_at, deviceTime: s.device_time,
        status: st, preview: screenPreview(s), openAlerts: get("SELECT COUNT(*) AS c FROM alerts WHERE screen_id = ? AND state != 'resolved'", s.id)?.c || 0,
        createdAt: s.created_at,
      }
    }).filter((s: any) => {
      if (search && !`${s.name} ${s.locationName} ${s.model || ''} ${s.platform}`.toLowerCase().includes(search)) return false
      if (locationFilter && locationFilter !== 'all' && s.locationId !== locationFilter) return false
      if (filter === 'online' && s.status.connection !== 'online') return false
      if (filter === 'offline' && s.status.connection !== 'offline') return false
      if (filter === 'never' && s.status.connection !== 'never_connected') return false
      if (filter === 'attention' && !s.status.needsAttention) return false
      if (filter === 'updating' && !(s.status.delivery === 'update_pending' || s.status.delivery === 'syncing')) return false
      if (filter === 'no_content' && s.status.delivery !== 'no_content') return false
      return true
    })
    return { screens: list, settings: { offlineThresholdSeconds: settings.offlineThresholdSeconds, offlineAlertMinutes: settings.offlineAlertMinutes }, serverTime: nowIso() }
  })

  app.post('/api/v1/screens/pair', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'devices.pair')
    rateLimit(`pair:${ctx.userId}`, 30, 600_000)
    const b = req.body as any
    const code = requireString(b?.code, 'Pairing code', 12).toUpperCase().replace(/[\s-]/g, '')
    if (!/^[A-Z2-9]{6}$/.test(code)) throw new HttpError(422, 'INVALID_CODE', 'Enter the 6-character code shown on the screen.')
    const name = requireString(b?.name, 'Screen name', 120)
    const locationId = requireString(b?.locationId, 'Outlet', 80)
    if (!get('SELECT id FROM locations WHERE id = ? AND org_id = ? AND status = ?', locationId, o.orgId, 'active')) throw new HttpError(404, 'NOT_FOUND', 'Outlet not found.')
    if (!inLocationScope(o, locationId)) throw new HttpError(403, 'OUT_OF_SCOPE', 'That outlet is outside your assigned scope.')
    const orientation = b?.orientation === 'portrait' ? 'portrait' : 'landscape'
    const session = get('SELECT * FROM pairing_sessions WHERE code = ?', code)
    if (!session) throw new HttpError(404, 'CODE_NOT_FOUND', 'That pairing code is not valid. Check the code on the screen and try again.')
    if (session.status !== 'pending') throw new HttpError(409, 'CODE_USED', 'That pairing code was already used. Refresh the code on the screen to get a new one.')
    if (session.expires_at <= nowIso()) {
      run("UPDATE pairing_sessions SET status = 'expired' WHERE id = ?", session.id)
      throw new HttpError(410, 'CODE_EXPIRED', 'That pairing code has expired. The screen will show a new code shortly.')
    }
    const platform = parseJson<any>(session.platform_json, {})
    const screenId = uuid()
    return tx(() => {
      const claimed = run("UPDATE pairing_sessions SET status = 'claimed', org_id = ?, location_id = ?, screen_id = ?, claimed_at = ? WHERE id = ? AND status = 'pending'", o.orgId, locationId, screenId, nowIso(), session.id)
      if (claimed.changes !== 1) throw new HttpError(409, 'CODE_USED', 'That pairing code was already used.')
      const now = nowIso()
      run(`INSERT INTO screens (id, org_id, location_id, name, orientation, orientation_mode, platform, app_version, model, os_version, status, capabilities_json, created_by, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        screenId, o.orgId, locationId, name, orientation, 'fixed', platform.platform || 'web', platform.appVersion || null, platform.model || null, platform.osVersion || null,
        'active', JSON.stringify(platform.capabilities || {}), ctx.userId, now, now)
      audit(o.orgId, 'user', ctx.userId, 'screen.paired', 'screen', screenId, `Paired screen “${name}”.`, { platform: platform.platform || 'web', locationId })
      return { ok: true, screenId, name, status: 'paired', note: 'Paired. The screen will connect shortly. Publish content to start playback.' }
    })
  })

  app.get('/api/v1/screens/:id', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'devices.read')
    const s = get('SELECT * FROM screens WHERE id = ? AND org_id = ?', (req.params as any).id, o.orgId)
    if (!s) throw new HttpError(404, 'NOT_FOUND', 'Screen not found.')
    if (!inLocationScope(o, s.location_id)) throw new HttpError(403, 'OUT_OF_SCOPE', 'That screen is outside your assigned scope.')
    const settings = orgSettings(o.orgId)
    const st = screenStatus(s, settings)
    const loc = get('SELECT * FROM locations WHERE id = ?', s.location_id)
    const manifestT = s.desired_generation ? get('SELECT * FROM release_targets WHERE screen_id = ? AND generation = ?', s.id, s.desired_generation) : null
    const manifest = manifestT ? parseJson<Manifest | null>(manifestT.manifest_json, null) : null
    const history = all('SELECT t.*, r.version_no, r.source, r.created_at AS release_created_at FROM release_targets t JOIN releases r ON r.id = t.release_id WHERE t.screen_id = ? ORDER BY t.generation DESC LIMIT 15', s.id)
      .map((t: any) => ({ id: t.id, releaseId: t.release_id, versionNo: t.version_no, source: t.source, generation: t.generation, status: t.status, error: t.error, createdAt: t.release_created_at, deliveredAt: t.delivered_at, appliedAt: t.applied_at }))
    return {
      screen: {
        id: s.id, name: s.name, locationId: s.location_id, locationName: loc?.name || '—', status: s.status,
        orientation: s.orientation, orientationMode: s.orientation_mode, platform: s.platform, appVersion: s.app_version,
        model: s.model, osVersion: s.os_version, capabilities: parseJson(s.capabilities_json, {}), sync: parseJson(s.sync_json, {}),
        desiredGeneration: s.desired_generation, appliedGeneration: s.applied_generation, appliedAt: s.applied_at,
        desiredReleaseId: s.desired_release_id, appliedReleaseId: s.applied_release_id,
        defaultPlaylistId: s.default_playlist_id, defaultPlaylistVersionId: s.default_playlist_version_id,
        defaultPlaylistName: s.default_playlist_id ? get('SELECT name FROM playlists WHERE id = ?', s.default_playlist_id)?.name || null : null,
        currentItem: s.current_item_json ? parseJson(s.current_item_json, null) : null, activeSource: s.active_source,
        freeBytes: s.free_bytes, cacheBytes: s.cache_bytes, width: s.width, height: s.height,
        lastSeenAt: s.last_seen_at, deviceTime: s.device_time, state: s.state, createdAt: s.created_at,
        statusInfo: st,
      },
      preview: screenPreview(s),
      manifestSummary: manifest ? {
        defaultPlaylist: manifest.defaultPlaylist ? { name: manifest.defaultPlaylist.name, versionId: manifest.defaultPlaylist.versionId, entries: manifest.defaultPlaylist.entries.length } : null,
        schedules: manifest.schedules.map((sc) => ({ id: sc.id, name: sc.name, rule: sc.rule, playlistName: sc.playlist.name, activeNow: false })),
        designs: Object.keys(manifest.designs).length, menus: Object.keys(manifest.menus).length,
        assets: Object.values(manifest.assets).map((a) => ({ id: a.id, name: a.name, kind: a.kind, sizeBytes: a.sizeBytes })),
      } : null,
      history,
      events: all("SELECT * FROM device_events WHERE screen_id = ? ORDER BY received_at DESC LIMIT 30", s.id).map((e: any) => ({ id: e.id, phase: e.phase, status: e.status, error: e.error, generation: e.generation, receivedAt: e.received_at })),
      playback: all('SELECT * FROM playback_events WHERE screen_id = ? ORDER BY received_at DESC LIMIT 20', s.id).map((e: any) => ({ id: e.id, itemType: e.item_type, itemLabel: e.item_label, eventType: e.event_type, startedAt: e.started_at, endedAt: e.ended_at, receivedAt: e.received_at })),
      commands: all('SELECT * FROM commands WHERE screen_id = ? ORDER BY created_at DESC LIMIT 20', s.id).map((c: any) => ({ id: c.id, action: c.action, state: c.state, createdAt: c.created_at, expiresAt: c.expires_at, completedAt: c.completed_at, result: parseJson(c.result_json, null) })),
      alerts: all("SELECT * FROM alerts WHERE screen_id = ? AND state != 'resolved' ORDER BY last_at DESC", s.id).map((a: any) => ({ id: a.id, type: a.type, severity: a.severity, state: a.state, message: a.message, firstAt: a.first_at, lastAt: a.last_at })),
      playlists: all("SELECT id, name, orientation, latest_approved_version_id FROM playlists WHERE org_id = ? AND archived_at IS NULL AND latest_approved_version_id IS NOT NULL ORDER BY updated_at DESC", o.orgId),
    }
  })

  app.patch('/api/v1/screens/:id', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'devices.manage')
    const s = get('SELECT * FROM screens WHERE id = ? AND org_id = ?', (req.params as any).id, o.orgId)
    if (!s) throw new HttpError(404, 'NOT_FOUND', 'Screen not found.')
    if (!inLocationScope(o, s.location_id)) throw new HttpError(403, 'OUT_OF_SCOPE', 'That screen is outside your assigned scope.')
    const b = req.body as any
    const name = b.name !== undefined ? requireString(b.name, 'Screen name', 120) : s.name
    const orientation = b.orientation ? (b.orientation === 'portrait' ? 'portrait' : 'landscape') : s.orientation
    const orientationMode = ['fixed', 'auto', 'landscape', 'portrait'].includes(b.orientationMode) ? b.orientationMode : s.orientation_mode
    let locationId = s.location_id
    if (b.locationId && b.locationId !== s.location_id) {
      if (!inLocationScope(o, b.locationId)) throw new HttpError(403, 'OUT_OF_SCOPE', 'You cannot move a screen into an outlet outside your scope.')
      if (!get('SELECT id FROM locations WHERE id = ? AND org_id = ?', b.locationId, o.orgId)) throw new HttpError(404, 'NOT_FOUND', 'Target outlet not found.')
      locationId = b.locationId
    }
    const moved = locationId !== s.location_id
    return tx(() => {
      run('UPDATE screens SET name = ?, orientation = ?, orientation_mode = ?, location_id = ?, updated_at = ? WHERE id = ?', name, orientation, orientationMode, locationId, nowIso(), s.id)
      let releaseId: string | null = null
      if (moved || orientation !== s.orientation || orientationMode !== s.orientation_mode) {
        const release = compileRelease(o.orgId, ctx.userId, 'screen_config', [s.id], { moved, locationId })
        releaseId = release.id
      }
      audit(o.orgId, 'user', ctx.userId, 'screen.updated', 'screen', s.id, `Screen “${name}” updated.${moved ? ' Moved to another outlet; content recompiled.' : ''}`, { moved, locationId, orientation, orientationMode })
      return { ok: true, releaseId, moved, note: moved ? 'Screen moved. A new release was compiled for the new outlet.' : undefined }
    })
  })

  app.post('/api/v1/screens/:id/unpair', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'devices.manage')
    const s = get("SELECT * FROM screens WHERE id = ? AND org_id = ? AND status = 'active'", (req.params as any).id, o.orgId)
    if (!s) throw new HttpError(404, 'NOT_FOUND', 'Screen not found.')
    if (!inLocationScope(o, s.location_id)) throw new HttpError(403, 'OUT_OF_SCOPE', 'That screen is outside your assigned scope.')
    const connected = s.last_seen_at && (Date.now() - Date.parse(s.last_seen_at)) < orgSettings(o.orgId).offlineThresholdSeconds * 1000
    return tx(() => {
      run("UPDATE screens SET status = 'retired', retired_at = ?, device_token_hash = NULL, updated_at = ? WHERE id = ?", nowIso(), nowIso(), s.id)
      run("UPDATE commands SET state = 'expired', completed_at = ? WHERE screen_id = ? AND state IN ('queued','accepted')", nowIso(), s.id)
      audit(o.orgId, 'user', ctx.userId, 'screen.unpaired', 'screen', s.id, `Screen “${s.name}” unpaired and retired.`)
      return {
        ok: true,
        note: connected ? 'Screen unpaired. Its credential is revoked and it will return to the pairing screen on its next request.' : 'Screen unpaired. It was offline, so its local content cannot be erased remotely until it reconnects; its cloud credential is already revoked.',
      }
    })
  })

  const ALLOWED_COMMANDS = ['sync_now', 'restart_player', 'clear_cache', 'request_logs']
  app.post('/api/v1/screens/:id/commands', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'devices.command')
    const s = get("SELECT * FROM screens WHERE id = ? AND org_id = ? AND status = 'active'", (req.params as any).id, o.orgId)
    if (!s) throw new HttpError(404, 'NOT_FOUND', 'Screen not found.')
    if (!inLocationScope(o, s.location_id)) throw new HttpError(403, 'OUT_OF_SCOPE', 'That screen is outside your assigned scope.')
    const action = String((req.body as any)?.action || '')
    if (!ALLOWED_COMMANDS.includes(action)) throw new HttpError(422, 'UNSUPPORTED_COMMAND', 'That remote action is not supported.')
    const online = s.last_seen_at && (Date.now() - Date.parse(s.last_seen_at)) < orgSettings(o.orgId).offlineThresholdSeconds * 1000
    const ttl = action === 'clear_cache' || action === 'restart_player' ? 10 : 30
    const id = uuid()
    run("INSERT INTO commands (id, org_id, screen_id, action, payload_json, state, requested_by, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?,?)",
      id, o.orgId, s.id, action, '{}', 'queued', ctx.userId, nowIso(), new Date(Date.now() + ttl * 60000).toISOString())
    audit(o.orgId, 'user', ctx.userId, 'screen.command_queued', 'screen', s.id, `Command "${action}" queued for “${s.name}”.`)
    return { ok: true, commandId: id, queued: true, note: online ? 'Command queued. The screen picks it up within a few seconds.' : 'Screen is offline. The command stays queued until it reconnects or expires.' }
  })

  // ----- Screen groups -----
  app.get('/api/v1/screen-groups', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'devices.read')
    const groups = all('SELECT * FROM screen_groups WHERE org_id = ? ORDER BY created_at', o.orgId).map((g: any) => ({
      id: g.id, name: g.name, locationId: g.location_id,
      screenIds: all('SELECT screen_id FROM screen_group_members WHERE group_id = ?', g.id).map((m: any) => m.screen_id),
    }))
    return { groups }
  })
  app.post('/api/v1/screen-groups', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'devices.manage')
    const b = req.body as any
    const name = requireString(b?.name, 'Group name', 80)
    const id = uuid()
    const locationId = b?.locationId && get('SELECT id FROM locations WHERE id = ? AND org_id = ?', b.locationId, o.orgId) ? String(b.locationId) : null
    run('INSERT INTO screen_groups (id, org_id, name, location_id, created_at) VALUES (?,?,?,?,?)', id, o.orgId, name, locationId, nowIso())
    if (Array.isArray(b?.screenIds)) {
      for (const sid of b.screenIds) {
        const s = get("SELECT id FROM screens WHERE id = ? AND org_id = ? AND status = 'active'", String(sid), o.orgId)
        if (s) run('INSERT OR IGNORE INTO screen_group_members (group_id, screen_id, org_id) VALUES (?,?,?)', id, s.id, o.orgId)
      }
    }
    return { id }
  })
  app.post('/api/v1/screen-groups/:id/members', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'devices.manage')
    const g = get('SELECT * FROM screen_groups WHERE id = ? AND org_id = ?', (req.params as any).id, o.orgId)
    if (!g) throw new HttpError(404, 'NOT_FOUND', 'Group not found.')
    const ids: string[] = Array.isArray((req.body as any)?.screenIds) ? (req.body as any).screenIds : []
    tx(() => {
      run('DELETE FROM screen_group_members WHERE group_id = ?', g.id)
      for (const sid of ids) {
        if (get("SELECT id FROM screens WHERE id = ? AND org_id = ? AND status = 'active'", String(sid), o.orgId)) run('INSERT OR IGNORE INTO screen_group_members (group_id, screen_id, org_id) VALUES (?,?,?)', g.id, String(sid), o.orgId)
      }
    })
    return { ok: true }
  })
  app.delete('/api/v1/screen-groups/:id', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'devices.manage')
    run('DELETE FROM screen_group_members WHERE group_id = ? AND org_id = ?', (req.params as any).id, o.orgId)
    run('DELETE FROM screen_groups WHERE id = ? AND org_id = ?', (req.params as any).id, o.orgId)
    return { ok: true }
  })

  // ================= DEVICE API (bootstrap + authenticated) =================
  app.post('/api/v1/device/pairing-sessions', async (req) => {
    rateLimit(`pair-new:${clientIp(req)}`, 40, 60_000)
    const b = req.body as any
    const platform = {
      platform: optionalString(b?.platform, 40) || 'web',
      appVersion: optionalString(b?.appVersion, 40),
      model: optionalString(b?.model, 80) || null,
      osVersion: optionalString(b?.osVersion, 80) || null,
      capabilities: b?.capabilities && typeof b.capabilities === 'object' ? b.capabilities : {},
      width: Number(b?.width) || null, height: Number(b?.height) || null,
    }
    const id = uuid(); const secret = randomToken(32)
    let code = randomPairCode()
    for (let i = 0; i < 10 && get("SELECT id FROM pairing_sessions WHERE code = ? AND status = 'pending'", code); i++) code = randomPairCode()
    const expiresAt = new Date(Date.now() + 8 * 60000).toISOString()
    run('INSERT INTO pairing_sessions (id, code, bootstrap_hash, platform_json, status, expires_at, created_at) VALUES (?,?,?,?,?,?,?)', id, code, sha256hex(secret), JSON.stringify(platform), 'pending', expiresAt, nowIso())
    return { pairingSessionId: id, pollSecret: secret, code, expiresAt, pollIntervalMs: 2000 }
  })

  app.get('/api/v1/device/pairing-sessions/:id', async (req) => {
    const { id } = req.params as any
    const secret = String(req.headers['x-device-secret'] || '')
    const session = get('SELECT * FROM pairing_sessions WHERE id = ?', id)
    if (!session || !safeEqual(sha256hex(secret), session.bootstrap_hash)) throw new HttpError(404, 'NOT_FOUND', 'Pairing session not found.')
    if (session.status === 'pending' && session.expires_at <= nowIso()) {
      run("UPDATE pairing_sessions SET status = 'expired' WHERE id = ? AND status = 'pending'", session.id)
      session.status = 'expired'
    }
    if (session.status === 'pending') return { status: 'pending', expiresAt: session.expires_at }
    if (session.status === 'expired') return { status: 'expired' }
    if (session.status === 'claimed') {
      const screen = get("SELECT s.*, o.name AS org_name, l.name AS location_name FROM screens s JOIN organisations o ON o.id = s.org_id JOIN locations l ON l.id = s.location_id WHERE s.id = ? AND s.status = 'active'", session.screen_id)
      if (!screen) return { status: 'expired' }
      const token = deviceTokenFor(screen.id)
      run('UPDATE screens SET device_token_hash = ? WHERE id = ?', sha256hex(token), screen.id)
      const firstDelivery = !session.token_delivered_at
      if (firstDelivery) run('UPDATE pairing_sessions SET token_delivered_at = ? WHERE id = ?', nowIso(), session.id)
      return {
        status: 'claimed',
        deviceToken: firstDelivery ? token : undefined,
        alreadyDelivered: !firstDelivery,
        screen: { id: screen.id, name: screen.name, orientation: screen.orientation, orientationMode: screen.orientation_mode, orgName: screen.org_name, locationName: screen.location_name },
      }
    }
    return { status: session.status }
  })

  app.get('/api/v1/device/manifest', async (req, reply) => {
    const screen = resolveDevice(req)
    if (!screen.desired_generation) return { status: 'waiting' }
    const target = get('SELECT * FROM release_targets WHERE screen_id = ? AND generation = ?', screen.id, screen.desired_generation)
    if (!target) return { status: 'waiting' }
    const etag = `"${target.manifest_hash}"`
    const inm = String(req.headers['if-none-match'] || '')
    reply.header('ETag', etag)
    if (inm.replace(/^W\//, '').trim() === etag && screen.applied_generation === screen.desired_generation && screen.applied_manifest_hash === target.manifest_hash) {
      reply.code(304)
      return ''
    }
    if (target.status === 'pending') {
      run("UPDATE release_targets SET status = 'delivered', delivered_at = ? WHERE id = ? AND status = 'pending'", nowIso(), target.id)
    }
    return { status: 'ok', manifest: parseJson(target.manifest_json, {}), manifestHash: target.manifest_hash, generation: target.generation, releaseVersion: get('SELECT version_no FROM releases WHERE id = ?', target.release_id)?.version_no || null }
  })

  app.post('/api/v1/device/heartbeat', async (req) => {
    const screen = resolveDevice(req)
    const b = req.body as any
    const now = nowIso()
    const sync = parseJson<any>(screen.sync_json, {})
    const lastError = b?.syncError ? String(b.syncError).slice(0, 500) : sync.lastError || null
    const nextSync = { ...sync, lastError: b?.syncing ? lastError : (b?.syncOk ? null : lastError), pendingGeneration: Number(b?.pendingGeneration) || null, lastHeartbeatState: b?.state || null }
    run(`UPDATE screens SET last_seen_at = ?, device_time = ?, state = ?, current_item_json = ?, active_source = ?, free_bytes = ?, cache_bytes = ?,
         app_version = COALESCE(?, app_version), platform = COALESCE(?, platform), model = COALESCE(?, model), os_version = COALESCE(?, os_version),
         width = COALESCE(?, width), height = COALESCE(?, height), sync_json = ?, updated_at = ? WHERE id = ?`,
      now, b?.deviceTime ? String(b.deviceTime).slice(0, 40) : now, String(b?.state || 'idle').slice(0, 40),
      b?.currentItem ? JSON.stringify({ type: String(b.currentItem.type || '').slice(0, 20), label: String(b.currentItem.label || '').slice(0, 120), startedAt: String(b.currentItem.startedAt || now).slice(0, 40) }) : null,
      b?.activeSource ? String(b.activeSource).slice(0, 60) : null,
      Number.isFinite(Number(b?.freeBytes)) ? Number(b.freeBytes) : null, Number.isFinite(Number(b?.cacheBytes)) ? Number(b.cacheBytes) : null,
      b?.appVersion ? String(b.appVersion).slice(0, 40) : null, b?.platform ? String(b.platform).slice(0, 40) : null,
      b?.model ? String(b.model).slice(0, 80) : null, b?.osVersion ? String(b.osVersion).slice(0, 80) : null,
      Number(b?.width) || null, Number(b?.height) || null, JSON.stringify(nextSync), now, screen.id)
    // Resolve offline alerts when the screen reports in.
    resolveAlert(screen.org_id, screen.id, 'offline', `Screen “${screen.name}” is back online.`)
    if (!lastError) resolveAlert(screen.org_id, screen.id, 'sync_failed', `Screen “${screen.name}” synced successfully.`)
    const commandsPending = get("SELECT COUNT(*) AS c FROM commands WHERE screen_id = ? AND state = 'queued' AND expires_at > ?", screen.id, now)?.c || 0
    return { ok: true, serverTime: now, desiredGeneration: screen.desired_generation, appliedGeneration: screen.applied_generation, commandsPending }
  })

  app.post('/api/v1/device/sync-events', async (req) => {
    const screen = resolveDevice(req)
    const events: any[] = Array.isArray((req.body as any)?.events) ? (req.body as any).events.slice(0, 100) : []
    const now = nowIso()
    let accepted = 0
    for (const ev of events) {
      const eventUuid = String(ev?.eventUuid || '').slice(0, 80)
      if (!eventUuid) continue
      const target = ev.generation ? get('SELECT * FROM release_targets WHERE screen_id = ? AND generation = ?', screen.id, Number(ev.generation)) : null
      if (ev.generation && !target) continue
      const phase = String(ev?.phase || 'unknown').slice(0, 40)
      try {
        run('INSERT INTO device_events (id, org_id, screen_id, release_id, generation, manifest_hash, phase, status, error, event_uuid, reported_at, received_at, payload_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
          uuid(), screen.org_id, screen.id, target?.release_id || null, target?.generation || null, target?.manifest_hash || null,
          phase, String(ev?.status || 'ok').slice(0, 20), ev?.error ? String(ev.error).slice(0, 500) : null, eventUuid, ev?.reportedAt ? String(ev.reportedAt).slice(0, 40) : now, now, JSON.stringify({ bytes: Number(ev?.bytes) || null }))
      } catch { continue }
      accepted++
      if (target && phase === 'verified' && target.status !== 'applied') {
        run("UPDATE release_targets SET status = 'verified', verified_at = COALESCE(verified_at, ?), error = NULL WHERE id = ?", now, target.id)
      }
      if (phase === 'failed') {
        const msg = ev?.error ? String(ev.error).slice(0, 500) : 'Download or verification failed on device.'
        if (target) run("UPDATE release_targets SET error = ?, status = CASE WHEN status = 'applied' THEN status ELSE 'pending' END WHERE id = ?", msg, target.id)
        const sync = parseJson<any>(screen.sync_json, {})
        run('UPDATE screens SET sync_json = ?, state = ?, updated_at = ? WHERE id = ?', JSON.stringify({ ...sync, lastError: msg }), 'sync_error', now, screen.id)
        const existing = get("SELECT * FROM alerts WHERE org_id = ? AND dedup_key = ?", screen.org_id, `sync_failed:${screen.id}`)
        if (existing) run("UPDATE alerts SET state = 'open', message = ?, last_at = ?, severity = 'warning' WHERE id = ?", `${screen.name}: ${msg}`, now, existing.id)
        else {
          const id = uuid()
          run("INSERT INTO alerts (id, org_id, screen_id, type, severity, state, message, dedup_key, first_at, last_at) VALUES (?,?,?,?,?,?,?,?,?,?)", id, screen.org_id, screen.id, 'sync_failed', 'warning', 'open', `${screen.name}: ${msg}`, `sync_failed:${screen.id}`, now, now)
          const owners = all("SELECT user_id FROM memberships WHERE org_id = ? AND role = 'owner' AND status = 'active'", screen.org_id)
          for (const ow of owners) notify(screen.org_id, ow.user_id, 'sync_failed', `Update failed on “${screen.name}”`, msg, `/app/screens/${screen.id}`)
        }
      }
    }
    return { ok: true, accepted }
  })

  app.post('/api/v1/device/applied', async (req) => {
    const screen = resolveDevice(req)
    const b = req.body as any
    const generation = Number(b?.generation)
    const manifestHash = String(b?.manifestHash || '')
    if (!Number.isInteger(generation) || generation <= 0) throw new HttpError(422, 'VALIDATION_ERROR', 'generation is required.')
    if (generation < screen.applied_generation) return { ok: true, stale: true, appliedGeneration: screen.applied_generation }
    const target = get('SELECT * FROM release_targets WHERE screen_id = ? AND generation = ?', screen.id, generation)
    if (!target || (manifestHash && target.manifest_hash !== manifestHash)) throw new HttpError(409, 'INVALID_RELEASE', 'This release was not issued to this screen.')
    // Idempotent: a device may re-send the acknowledgement after a lost response or restart.
    if (screen.applied_generation === generation && screen.applied_release_id === target.release_id) {
      return { ok: true, appliedGeneration: generation, alreadyApplied: true }
    }
    const now = nowIso()
    tx(() => {
      run("UPDATE release_targets SET status = 'applied', applied_at = ?, error = NULL WHERE id = ?", now, target.id)
      run("UPDATE release_targets SET status = 'superseded' WHERE screen_id = ? AND generation < ? AND status IN ('pending','delivered','verified')", screen.id, generation)
      const sync = parseJson<any>(screen.sync_json, {})
      run(`UPDATE screens SET applied_generation = ?, applied_release_id = ?, applied_manifest_hash = ?, applied_at = ?, state = 'playing', sync_json = ?, last_seen_at = ?, updated_at = ? WHERE id = ?`,
        generation, target.release_id, target.manifest_hash, now, JSON.stringify({ ...sync, lastError: null }), now, now, screen.id)
      run('INSERT OR IGNORE INTO device_events (id, org_id, screen_id, release_id, generation, manifest_hash, phase, status, event_uuid, reported_at, received_at, payload_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
        uuid(), screen.org_id, screen.id, target.release_id, generation, target.manifest_hash, 'activated', 'ok', `applied-${screen.id}-${generation}`, b?.appliedAt ? String(b.appliedAt).slice(0, 40) : now, now, '{}')
    })
    resolveAlert(screen.org_id, screen.id, 'sync_failed', `Screen “${screen.name}” applied release generation ${generation}.`)
    audit(screen.org_id, 'device', screen.id, 'device.release_applied', 'screen', screen.id, `Screen “${screen.name}” applied generation ${generation}.`, { generation, releaseId: target.release_id })
    return { ok: true, appliedGeneration: generation }
  })

  app.post('/api/v1/device/playback-events', async (req) => {
    const screen = resolveDevice(req)
    const events: any[] = Array.isArray((req.body as any)?.events) ? (req.body as any).events.slice(0, 100) : []
    const now = nowIso()
    for (const ev of events) {
      const gen = Number(ev?.generation) || null
      run('INSERT INTO playback_events (id, org_id, screen_id, release_id, generation, item_type, item_label, event_type, started_at, ended_at, received_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        uuid(), screen.org_id, screen.id, screen.applied_release_id, gen, String(ev?.itemType || '').slice(0, 20), String(ev?.itemLabel || '').slice(0, 160), String(ev?.eventType || 'started').slice(0, 20),
        ev?.startedAt ? String(ev.startedAt).slice(0, 40) : null, ev?.endedAt ? String(ev.endedAt).slice(0, 40) : null, now)
    }
    return { ok: true, accepted: events.length }
  })

  app.get('/api/v1/device/assets/:assetId', async (req, reply) => {
    const screen = resolveDevice(req)
    const assetId = (req.params as any).assetId
    const target = screen.desired_generation ? get('SELECT manifest_json FROM release_targets WHERE screen_id = ? AND generation = ?', screen.id, screen.desired_generation) : null
    const manifest = target ? parseJson<Manifest | null>(target.manifest_json, null) : null
    if (!manifest || !manifest.assets[assetId]) throw new HttpError(403, 'ASSET_NOT_IN_MANIFEST', 'This asset is not part of the screen’s current release.')
    const asset = get('SELECT * FROM assets WHERE id = ? AND org_id = ?', assetId, screen.org_id)
    if (!asset) throw new HttpError(404, 'NOT_FOUND', 'Asset not found.')
    return sendAssetFile(req, reply, asset)
  })

  app.get('/api/v1/device/commands', async (req) => {
    const screen = resolveDevice(req)
    const now = nowIso()
    const rows = all("SELECT * FROM commands WHERE screen_id = ? AND state = 'queued' AND expires_at > ? ORDER BY created_at ASC LIMIT 10", screen.id, now)
    for (const c of rows) run("UPDATE commands SET state = 'accepted', acked_at = ? WHERE id = ? AND state = 'queued'", now, c.id)
    return { commands: rows.map((c: any) => ({ id: c.id, action: c.action, payload: parseJson(c.payload_json, {}), createdAt: c.created_at, expiresAt: c.expires_at })) }
  })

  app.post('/api/v1/device/commands/:id/result', async (req) => {
    const screen = resolveDevice(req)
    const c = get('SELECT * FROM commands WHERE id = ? AND screen_id = ?', (req.params as any).id, screen.id)
    if (!c) throw new HttpError(404, 'NOT_FOUND', 'Command not found.')
    const b = req.body as any
    const ok = !!b?.ok
    const state = ok ? 'succeeded' : 'failed'
    const result = b?.result && typeof b.result === 'object' ? JSON.stringify(b.result).slice(0, 4000) : JSON.stringify({ message: optionalString(b?.message, 300) })
    run("UPDATE commands SET state = ?, completed_at = ?, result_json = ? WHERE id = ? AND state IN ('queued','accepted')", state, nowIso(), result, c.id)
    audit(screen.org_id, 'device', screen.id, 'device.command_result', 'screen', screen.id, `Command "${c.action}" ${state} on “${screen.name}”.`, { commandId: c.id, ok })
    return { ok: true }
  })
}
