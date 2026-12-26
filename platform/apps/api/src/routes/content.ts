import type { FastifyInstance } from 'fastify'
import { all, get, run, tx, parseJson } from '../db.ts'
import { HttpError, uuid, nowIso, requireString, optionalString, sha256hex, isValidTimezone } from '../util.ts'
import { requireAuth, requirePermission, requireOrg, audit, notify, inLocationScope, type AuthContext } from '../auth.ts'
import {
  buildMenuData, validatePlaylistVersion, screensAffectedByItems,
} from '../release.ts'
import {
  createApproval, publishPlaylist, validateScheduleInput, saveSchedule, archiveSchedule, canDirectPublish,
} from '../menu-service.ts'
import { approveRequest, rejectRequest, withdrawRequest, getApprovalContext } from '../publish-service.ts'
import { nextOccurrences, type ScheduleRule, type Scene, type PlaylistEntry } from '../../../../packages/shared/src/index.ts'

function scopeTargets(ctx: AuthContext, screenIds: string[]): string[] {
  const o = requireOrg(ctx)
  const unique = [...new Set((screenIds || []).map(String))]
  for (const id of unique) {
    const s = get("SELECT * FROM screens WHERE id = ? AND org_id = ? AND status = 'active'", id, o.orgId)
    if (!s) throw new HttpError(404, 'SCREEN_NOT_FOUND', `Screen ${id} was not found.`)
    if (!inLocationScope(o, s.location_id)) throw new HttpError(403, 'OUT_OF_SCOPE', 'One or more target screens are outside your assigned outlets.')
  }
  return unique
}

function sanitizeEntries(orgId: string, raw: any): PlaylistEntry[] {
  if (!Array.isArray(raw)) throw new HttpError(422, 'VALIDATION_ERROR', 'Entries must be a list.')
  if (raw.length > 100) throw new HttpError(422, 'VALIDATION_ERROR', 'A playlist can have at most 100 items.')
  const out: PlaylistEntry[] = []
  for (const e of raw) {
    const type = e?.type
    const durationMs = Math.round(Number(e?.durationMs))
    if (!['image', 'video', 'design', 'menu'].includes(type)) throw new HttpError(422, 'VALIDATION_ERROR', 'Unknown playlist item type.')
    if (!Number.isFinite(durationMs) || durationMs < 1000 || durationMs > 24 * 3600 * 1000) throw new HttpError(422, 'VALIDATION_ERROR', 'Each item needs a duration between 1 second and 24 hours.')
    if (type === 'image' || type === 'video' || type === 'audio') {
      const asset = get("SELECT * FROM assets WHERE id = ? AND org_id = ? AND archived_at IS NULL", e.assetId, orgId)
      if (!asset || asset.status !== 'ready') throw new HttpError(422, 'MISSING_MEDIA', 'A selected media item is missing or not ready.')
      if (type === 'image' && asset.kind !== 'image') throw new HttpError(422, 'VALIDATION_ERROR', 'Only image assets can be added as image items.')
      if (type === 'video' && asset.kind !== 'video') throw new HttpError(422, 'VALIDATION_ERROR', 'Only video assets can be added as video items.')
      out.push({ id: e.id || uuid(), type, assetId: asset.id, durationMs, trimStartMs: e.trimStartMs ?? undefined, trimEndMs: e.trimEndMs ?? undefined })
    } else if (type === 'design') {
      const dv = get('SELECT dv.*, d.status AS design_status FROM design_versions dv JOIN designs d ON d.id = dv.design_id WHERE dv.id = ? AND dv.org_id = ?', e.designVersionId, orgId)
      if (!dv || dv.design_status !== 'active') throw new HttpError(422, 'MISSING_DESIGN', 'A selected design is missing or archived.')
      out.push({ id: e.id || uuid(), type: 'design', designVersionId: dv.id, durationMs })
    } else if (type === 'menu') {
      const mv = get('SELECT mv.*, m.status AS menu_status FROM menu_versions mv JOIN menus m ON m.id = mv.menu_id WHERE mv.id = ? AND mv.org_id = ?', e.menuVersionId, orgId)
      if (!mv || mv.menu_status !== 'active') throw new HttpError(422, 'MISSING_MENU', 'A selected menu is missing or archived.')
      out.push({ id: e.id || uuid(), type: 'menu', menuVersionId: mv.id, durationMs })
    }
  }
  return out
}

function resolvePlaylistBody(version: any, locationId: string | null, orgId: string) {
  if (!version) return []
  const entries = parseJson<PlaylistEntry[]>(version.entries_json, [])
  return entries.map((e) => {
    if (e.type === 'image' || e.type === 'video') {
      const a = get("SELECT id, name, kind, mime, width, height, duration_ms FROM assets WHERE id = ? AND org_id = ?", e.assetId, orgId)
      return { ...e, asset: a ? { ...a, previewUrl: `/api/v1/assets/${a.id}/file` } : null }
    }
    if (e.type === 'design') {
      const dv = get('SELECT * FROM design_versions WHERE id = ? AND org_id = ?', e.designVersionId, orgId)
      return { ...e, scene: dv ? parseJson<Scene | null>(dv.scene_json, null) : null }
    }
    if (e.type === 'menu') {
      return { ...e, menu: buildMenuData(orgId, e.menuVersionId, locationId) }
    }
    return e
  })
}

export default async function contentRoutes(app: FastifyInstance) {
  // ================= PLAYGROUND: Playlists =================
  app.get('/api/v1/playlists', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'playlists.read')
    const rows = all("SELECT p.*, u.name AS author FROM playlists p LEFT JOIN users u ON u.id = p.created_by WHERE p.org_id = ? AND p.archived_at IS NULL ORDER BY p.updated_at DESC", o.orgId)
    const playlists = rows.map((p: any) => {
      const draft = p.draft_version_id ? get('SELECT * FROM playlist_versions WHERE id = ?', p.draft_version_id) : null
      const approved = p.latest_approved_version_id ? get('SELECT * FROM playlist_versions WHERE id = ?', p.latest_approved_version_id) : null
      const entries = parseJson<PlaylistEntry[]>(draft?.entries_json, [])
      return {
        id: p.id, name: p.name, orientation: p.orientation, author: p.author || '—', createdAt: p.created_at, updatedAt: p.updated_at,
        draftVersionId: p.draft_version_id, draftVersionNo: draft?.version_no || null, draftState: draft?.state || null,
        latestApprovedVersionId: p.latest_approved_version_id, approvedVersionNo: approved?.version_no || null,
        status: draft && approved && draft.id === approved.id ? 'approved' : approved ? 'changes' : 'draft',
        entryCount: entries.length, totalDurationMs: entries.reduce((s, e) => s + (e.durationMs || 0), 0),
        entries: entries.slice(0, 4), targetCount: get("SELECT COUNT(*) AS c FROM screens WHERE org_id = ? AND default_playlist_id = ? AND status = 'active'", o.orgId, p.id)?.c || 0,
      }
    })
    return { playlists }
  })

  app.post('/api/v1/playlists', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'playlists.edit')
    const b = req.body as any
    const name = requireString(b?.name, 'Playlist name', 160)
    const orientation = b?.orientation === 'portrait' ? 'portrait' : 'landscape'
    const id = uuid(); const verId = uuid(); const now = nowIso()
    tx(() => {
      run('INSERT INTO playlists (id, org_id, name, orientation, draft_version_id, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', id, o.orgId, name, orientation, verId, ctx.userId, now, now)
      run("INSERT INTO playlist_versions (id, org_id, playlist_id, version_no, entries_json, state, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)", verId, o.orgId, id, 1, '[]', 'draft', ctx.userId, now)
    })
    audit(o.orgId, 'user', ctx.userId, 'playlist.created', 'playlist', id, `Playlist “${name}” created.`)
    return { id, versionId: verId }
  })

  app.get('/api/v1/playlists/:id', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'playlists.read')
    const p = get("SELECT * FROM playlists WHERE id = ? AND org_id = ? AND archived_at IS NULL", (req.params as any).id, o.orgId)
    if (!p) throw new HttpError(404, 'NOT_FOUND', 'Playlist not found.')
    const q = req.query as any
    const locationId = q.locationId && q.locationId !== 'all' ? String(q.locationId) : null
    const draft = p.draft_version_id ? get('SELECT * FROM playlist_versions WHERE id = ?', p.draft_version_id) : null
    const approved = p.latest_approved_version_id ? get('SELECT * FROM playlist_versions WHERE id = ?', p.latest_approved_version_id) : null
    const versions = all('SELECT id, version_no, state, created_at, approved_by, approved_at FROM playlist_versions WHERE playlist_id = ? ORDER BY version_no DESC', p.id)
    return {
      id: p.id, name: p.name, orientation: p.orientation, updatedAt: p.updated_at,
      draftVersionId: p.draft_version_id, draftVersionNo: draft?.version_no, draftState: draft?.state,
      latestApprovedVersionId: p.latest_approved_version_id,
      transition: draft?.transition || 'cut', audioPolicy: parseJson(draft?.audio_policy_json, { mode: 'video_only', volume: 0.8 }),
      entries: resolvePlaylistBody(draft, locationId, o.orgId),
      versions,
      targetScreens: all("SELECT id, name, location_id FROM screens WHERE org_id = ? AND default_playlist_id = ? AND status = 'active'", o.orgId, p.id),
      validationErrors: draft ? validatePlaylistVersion(o.orgId, draft) : [],
    }
  })

  app.put('/api/v1/playlists/:id', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'playlists.edit')
    const p = get("SELECT * FROM playlists WHERE id = ? AND org_id = ? AND archived_at IS NULL", (req.params as any).id, o.orgId)
    if (!p) throw new HttpError(404, 'NOT_FOUND', 'Playlist not found.')
    const b = req.body as any
    const name = b.name !== undefined ? requireString(b.name, 'Playlist name', 160) : p.name
    const orientation = b.orientation ? (b.orientation === 'portrait' ? 'portrait' : 'landscape') : p.orientation
    const entries = b.entries !== undefined ? sanitizeEntries(o.orgId, b.entries) : null
    const transition = b.transition === 'fade' ? 'fade' : 'cut'
    let audioPolicy = { mode: 'video_only', volume: 0.8 }
    if (b.audioPolicy && typeof b.audioPolicy === 'object') {
      audioPolicy = { mode: b.audioPolicy.mode === 'mute_all' ? 'mute_all' : 'video_only', volume: Math.min(1, Math.max(0, Number(b.audioPolicy.volume ?? 0.8))) }
    }
    const now = nowIso()
    let versionId = p.draft_version_id
    tx(() => {
      const cur = versionId ? get('SELECT * FROM playlist_versions WHERE id = ?', versionId) : null
      if (cur && cur.state === 'draft') {
        if (entries) run('UPDATE playlist_versions SET entries_json = ?, transition = ?, audio_policy_json = ? WHERE id = ?', JSON.stringify(entries), transition, JSON.stringify(audioPolicy), cur.id)
        else run('UPDATE playlist_versions SET transition = ?, audio_policy_json = ? WHERE id = ?', transition, JSON.stringify(audioPolicy), cur.id)
      } else {
        const max = get('SELECT COALESCE(MAX(version_no), 0) AS m FROM playlist_versions WHERE playlist_id = ?', p.id)?.m || 0
        versionId = uuid()
        run("INSERT INTO playlist_versions (id, org_id, playlist_id, version_no, entries_json, transition, audio_policy_json, state, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
          versionId, o.orgId, p.id, max + 1, JSON.stringify(entries || []), transition, JSON.stringify(audioPolicy), 'draft', ctx.userId, now)
        run('UPDATE playlists SET draft_version_id = ? WHERE id = ?', versionId, p.id)
      }
      run('UPDATE playlists SET name = ?, orientation = ?, updated_at = ? WHERE id = ?', name, orientation, now, p.id)
    })
    const ver = get('SELECT * FROM playlist_versions WHERE id = ?', versionId)!
    const errors = validatePlaylistVersion(o.orgId, ver)
    return { ok: true, versionId, warnings: errors, totalDurationMs: parseJson<PlaylistEntry[]>(ver.entries_json, []).reduce((s, e) => s + e.durationMs, 0) }
  })

  app.post('/api/v1/playlists/:id/duplicate', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'playlists.edit')
    const p = get("SELECT * FROM playlists WHERE id = ? AND org_id = ? AND archived_at IS NULL", (req.params as any).id, o.orgId)
    if (!p) throw new HttpError(404, 'NOT_FOUND', 'Playlist not found.')
    const src = p.draft_version_id ? get('SELECT * FROM playlist_versions WHERE id = ?', p.draft_version_id) : null
    if (!src) throw new HttpError(409, 'NO_VERSION', 'Playlist has no version to copy.')
    const id = uuid(); const verId = uuid(); const now = nowIso()
    const name = `${p.name} (copy)`.slice(0, 160)
    tx(() => {
      run('INSERT INTO playlists (id, org_id, name, orientation, draft_version_id, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', id, o.orgId, name, p.orientation, verId, ctx.userId, now, now)
      run("INSERT INTO playlist_versions (id, org_id, playlist_id, version_no, entries_json, transition, audio_policy_json, state, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
        verId, o.orgId, id, 1, src.entries_json, src.transition, src.audio_policy_json, 'draft', ctx.userId, now)
    })
    return { id }
  })

  app.post('/api/v1/playlists/:id/archive', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'playlists.edit')
    const p = get("SELECT * FROM playlists WHERE id = ? AND org_id = ? AND archived_at IS NULL", (req.params as any).id, o.orgId)
    if (!p) throw new HttpError(404, 'NOT_FOUND', 'Playlist not found.')
    const assigned = all("SELECT name FROM screens WHERE org_id = ? AND default_playlist_id = ? AND status = 'active'", o.orgId, p.id)
    if (assigned.length > 0) throw new HttpError(409, 'IN_USE', `This playlist is the default for: ${assigned.map((s: any) => s.name).join(', ')}. Assign different content to those screens first.`)
    const sched = all('SELECT name, playlist_ids_json FROM schedules WHERE org_id = ? AND archived_at IS NULL', o.orgId).filter((s: any) => parseJson<string[]>(s.playlist_ids_json, []).includes(p.id))
    if (sched.length > 0) throw new HttpError(409, 'IN_USE', `This playlist is used by schedules: ${sched.map((s: any) => s.name).join(', ')}. Remove or change those schedules first.`)
    run('UPDATE playlists SET archived_at = ?, updated_at = ? WHERE id = ?', nowIso(), nowIso(), p.id)
    audit(o.orgId, 'user', ctx.userId, 'playlist.archived', 'playlist', p.id, `Playlist “${p.name}” archived.`)
    return { ok: true }
  })

  app.post('/api/v1/playlists/:id/publish', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'playlists.edit')
    const p = get("SELECT * FROM playlists WHERE id = ? AND org_id = ? AND archived_at IS NULL", (req.params as any).id, o.orgId)
    if (!p) throw new HttpError(404, 'NOT_FOUND', 'Playlist not found.')
    const b = req.body as any
    const versionId = b?.versionId ? String(b.versionId) : p.draft_version_id
    if (!versionId) throw new HttpError(409, 'NO_VERSION', 'Save the playlist first.')
    const ver = get('SELECT * FROM playlist_versions WHERE id = ? AND playlist_id = ? AND org_id = ?', versionId, p.id, o.orgId)
    if (!ver) throw new HttpError(404, 'NOT_FOUND', 'Playlist version not found.')
    const errors = validatePlaylistVersion(o.orgId, ver)
    if (errors.length > 0) throw new HttpError(422, 'CONTENT_INVALID', errors.join(' '), { errors })
    const rawTargets = Array.isArray(b?.targetScreenIds) ? b.targetScreenIds : []
    if (rawTargets.length === 0) throw new HttpError(422, 'NO_TARGETS', 'Choose at least one screen to publish to.', { field: 'targetScreenIds' })
    const targetScreenIds = scopeTargets(ctx, rawTargets)
    const makeDefault = b?.makeDefault !== false
    if (canDirectPublish(o.role, 'playlists.publish')) {
      const release = publishPlaylist(o.orgId, ctx.userId, p.id, ver.id, targetScreenIds, makeDefault)
      return { status: 'published', releaseId: release.id, releaseVersion: release.versionNo, targetCount: release.targetCount, note: `Release v${release.versionNo} queued for ${release.targetCount} screen(s). Devices will download and apply it when online.` }
    }
    const screens = targetScreenIds.map((id) => get('SELECT name FROM screens WHERE id = ?', id)?.name).filter(Boolean)
    const entries = parseJson<PlaylistEntry[]>(ver.entries_json, [])
    const approvalId = createApproval(
      o.orgId, ctx.userId, 'playlist_publish', `Publish playlist: ${p.name}`,
      `Version ${ver.version_no} with ${entries.length} item(s) → ${screens.join(', ')}`,
      { playlistId: p.id, versionId: ver.id, targetScreenIds, makeDefault, entryCount: entries.length, playlistName: p.name, screenNames: screens, versionNo: ver.version_no },
      targetScreenIds,
    )
    return { status: 'pending_approval', approvalId, note: 'Submitted for approval. Screens do not change until an owner or approver accepts.' }
  })

  // ================= SCHEDULES =================
  app.get('/api/v1/schedules', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'schedules.read')
    const rows = all('SELECT * FROM schedules WHERE org_id = ? AND archived_at IS NULL ORDER BY created_at DESC', o.orgId)
    const screenRows = all("SELECT id, name, location_id FROM screens WHERE org_id = ? AND status = 'active'", o.orgId)
    const screenById = new Map(screenRows.map((s: any) => [s.id, s]))
    const schedules = rows.map((s: any) => {
      const playlistIds = parseJson<string[]>(s.playlist_ids_json, [])
      return {
        id: s.id, name: s.name, timezone: s.timezone, startDate: s.start_date, endDate: s.end_date,
        weekdays: parseJson<number[]>(s.weekdays_json, []), startTime: s.start_time, endTime: s.end_time,
        recurrence: s.recurrence, intervalDays: s.interval_days, anchorDate: s.anchor_date, priority: s.priority,
        playlistIds, playlists: playlistIds.map((pid) => get('SELECT id, name, latest_approved_version_id FROM playlists WHERE id = ? AND org_id = ?', pid, o.orgId)).filter(Boolean),
        targetScreenIds: parseJson<string[]>(s.target_screen_ids_json, []),
        targets: parseJson<string[]>(s.target_screen_ids_json, []).map((id) => screenById.get(id)).filter(Boolean),
        versionNo: s.version_no, createdAt: s.created_at, updatedAt: s.updated_at,
      }
    })
    return { schedules }
  })

  app.post('/api/v1/schedules/validate', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'schedules.read')
    const raw = { ...(req.body as any), id: (req.body as any)?.id }
    const input = validateScheduleInput(o.orgId, raw)
    const allRules = all('SELECT * FROM schedules WHERE org_id = ? AND archived_at IS NULL', o.orgId)
    const conflicts: string[] = []
    for (const s of allRules) {
      if (s.id === input.id) continue
      const targets = parseJson<string[]>(s.target_screen_ids_json, [])
      if (!targets.some((t) => input.targetScreenIds.includes(t))) continue
      const overlapDay = (parseJson<number[]>(s.weekdays_json, []).some((d) => input.weekdays.includes(d))) || input.recurrence !== 'weekly' || s.recurrence !== 'weekly'
      if (!overlapDay) continue
      const sStart = s.start_time, sEnd = s.end_time
      if (input.startTime < sEnd && input.endTime > sStart) conflicts.push(`Overlaps “${s.name}” (${sStart}–${sEnd}). Higher priority (${input.priority > s.priority ? 'this rule' : `“${s.name}”`}) wins on shared screens.`)
    }
    const rule: ScheduleRule = {
      timezone: input.timezone, startDate: input.startDate, endDate: input.endDate, weekdays: input.weekdays,
      startTime: input.startTime, endTime: input.endTime, recurrence: input.recurrence,
      intervalDays: input.intervalDays ?? undefined, anchorDate: input.anchorDate ?? undefined, priority: input.priority,
    }
    return { valid: true, input, conflicts, occurrences: nextOccurrences(rule, new Date(), 5) }
  })

  app.post('/api/v1/schedules', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'schedules.edit')
    const raw = { ...(req.body as any), id: undefined }
    const input = validateScheduleInput(o.orgId, raw)
    input.targetScreenIds = scopeTargets(ctx, input.targetScreenIds)
    if (canDirectPublish(o.role, 'schedules.publish')) {
      const result = saveSchedule(o.orgId, ctx.userId, input)
      return { status: 'published', ...result, note: `Schedule saved. Release v${result.release.versionNo} queued for ${result.release.targetCount} screen(s).` }
    }
    const approvalId = createApproval(o.orgId, ctx.userId, 'schedule_publish', `Publish schedule: ${input.name}`, `${input.recurrence} ${input.startTime}–${input.endTime} on ${input.targetScreenIds.length} screen(s)`, input, input.targetScreenIds)
    return { status: 'pending_approval', approvalId, note: 'Submitted for approval. The schedule is not active until approved.' }
  })

  app.put('/api/v1/schedules/:id', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'schedules.edit')
    const existing = get('SELECT * FROM schedules WHERE id = ? AND org_id = ? AND archived_at IS NULL', (req.params as any).id, o.orgId)
    if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Schedule not found.')
    const raw = { ...(req.body as any), id: existing.id }
    const input = validateScheduleInput(o.orgId, raw)
    input.targetScreenIds = scopeTargets(ctx, input.targetScreenIds)
    if (canDirectPublish(o.role, 'schedules.publish')) {
      const result = saveSchedule(o.orgId, ctx.userId, input)
      return { status: 'published', ...result, note: `Schedule updated. Release v${result.release.versionNo} queued for ${result.release.targetCount} screen(s).` }
    }
    const approvalId = createApproval(o.orgId, ctx.userId, 'schedule_publish', `Update schedule: ${input.name}`, `${input.recurrence} ${input.startTime}–${input.endTime} on ${input.targetScreenIds.length} screen(s)`, input, input.targetScreenIds)
    return { status: 'pending_approval', approvalId, note: 'Submitted for approval. The schedule is not changed until approved.' }
  })

  app.delete('/api/v1/schedules/:id', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'schedules.edit')
    const result = archiveSchedule(o.orgId, ctx.userId, (req.params as any).id)
    return result
  })

  // ================= APPROVALS =================
  app.get('/api/v1/approvals', async (req) => {
    const ctx = requireAuth(req)
    const o = requireOrg(ctx)
    const q = req.query as any
    const canSeeAll = ctx.permissions.includes('content.approve')
    const rows = all('SELECT a.*, u.name AS requester_name, d.name AS decider_name FROM approval_requests a LEFT JOIN users u ON u.id = a.requester_id LEFT JOIN users d ON d.id = a.decided_by WHERE a.org_id = ? ORDER BY a.created_at DESC LIMIT 200', o.orgId)
      .filter((a: any) => canSeeAll || a.requester_id === ctx.userId)
      .filter((a: any) => !q.status || a.status === q.status)
    const screenNames = new Map(all('SELECT id, name FROM screens WHERE org_id = ?', o.orgId).map((s: any) => [s.id, s.name]))
    const approvals = rows.map((a: any) => ({
      id: a.id, type: a.type, title: a.title, summary: a.summary, status: a.status,
      requesterId: a.requester_id, requester: a.requester_name || '—', decidedBy: a.decider_name || null,
      reason: a.reason, createdAt: a.created_at, decidedAt: a.decided_at,
      targetScreenIds: parseJson<string[]>(a.target_screen_ids_json, []),
      targets: parseJson<string[]>(a.target_screen_ids_json, []).map((id) => screenNames.get(id) || 'Removed screen'),
      canDecide: canSeeAll && a.status === 'pending',
      canWithdraw: a.requester_id === ctx.userId && a.status === 'pending',
      payload: parseJson<any>(a.payload_json, {}),
      isMine: a.requester_id === ctx.userId,
    }))
    return { approvals, canApprove: canSeeAll }
  })

  app.post('/api/v1/approvals/:id/approve', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'content.approve')
    const result = approveRequest(o.orgId, ctx.userId, o.role, o.locationIds, (req.params as any).id, optionalString((req.body as any)?.comment, 500))
    return result
  })

  app.post('/api/v1/approvals/:id/reject', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'content.approve')
    const result = rejectRequest(o.orgId, ctx.userId, (req.params as any).id, String((req.body as any)?.reason || ''))
    return result
  })

  app.post('/api/v1/approvals/:id/withdraw', async (req) => {
    const ctx = requireAuth(req)
    const o = requireOrg(ctx)
    return withdrawRequest(o.orgId, ctx.userId, (req.params as any).id)
  })

  // ================= RELEASES =================
  app.get('/api/v1/releases', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'releases.read')
    const rows = all('SELECT r.*, u.name AS actor_name, (SELECT COUNT(*) FROM release_targets t WHERE t.release_id = r.id) AS target_count FROM releases r LEFT JOIN users u ON u.id = r.actor_id WHERE r.org_id = ? ORDER BY r.version_no DESC LIMIT 100', o.orgId)
    const releases = rows.map((r: any) => {
      const stats = all('SELECT status, COUNT(*) AS c FROM release_targets WHERE release_id = ? GROUP BY status', r.id)
      const by: Record<string, number> = {}
      for (const s of stats) by[s.status] = s.c
      return {
        id: r.id, versionNo: r.version_no, source: r.source, sourceInfo: parseJson(r.source_json, {}), rollbackOf: r.rollback_of,
        actor: r.actor_name || 'System', createdAt: r.created_at, targetCount: r.target_count,
        applied: by.applied || 0, pending: (by.pending || 0), failed: by.failed || 0, total: r.target_count,
        status: (by.failed || 0) > 0 ? 'attention' : (by.pending || 0) > 0 ? 'in_progress' : 'applied',
      }
    })
    return { releases }
  })

  app.get('/api/v1/releases/:id', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'releases.read')
    const r = get('SELECT r.*, u.name AS actor_name FROM releases r LEFT JOIN users u ON u.id = r.actor_id WHERE r.id = ? AND r.org_id = ?', (req.params as any).id, o.orgId)
    if (!r) throw new HttpError(404, 'NOT_FOUND', 'Release not found.')
    const targets = all('SELECT t.*, s.name AS screen_name, s.last_seen_at, s.desired_generation, s.applied_generation, s.default_playlist_id FROM release_targets t LEFT JOIN screens s ON s.id = t.screen_id WHERE t.release_id = ? ORDER BY t.created_at', r.id)
      .map((t: any) => {
        const m = parseJson<any>(t.manifest_json, {})
        return {
          id: t.id, screenId: t.screen_id, screenName: t.screen_name || 'Removed screen', generation: t.generation,
          status: t.status, error: t.error, deliveredAt: t.delivered_at, verifiedAt: t.verified_at, appliedAt: t.applied_at,
          lastSeenAt: t.last_seen_at, isCurrent: t.desired_generation === t.generation,
          summary: {
            defaultPlaylist: m.defaultPlaylist?.name || null, scheduleCount: m.schedules?.length || 0,
            designCount: Object.keys(m.designs || {}).length, menuCount: Object.keys(m.menus || {}).length,
            assetCount: Object.keys(m.assets || {}).length, totalAssetBytes: Object.values(m.assets || {}).reduce((s: number, a: any) => s + (a.sizeBytes || 0), 0),
            manifestHash: t.manifest_hash,
          },
        }
      })
    return { release: { id: r.id, versionNo: r.version_no, source: r.source, sourceInfo: parseJson(r.source_json, {}), actor: r.actor_name || 'System', createdAt: r.created_at, rollbackOf: r.rollback_of, status: r.status }, targets }
  })

  app.post('/api/v1/releases/:id/retry', async (req) => {
    const ctx = requireAuth(req)
    const o = requireOrg(ctx)
    if (!ctx.permissions.includes('devices.command') && !ctx.permissions.includes('releases.publish')) throw new HttpError(403, 'FORBIDDEN', 'You cannot retry releases.')
    const r = get('SELECT * FROM releases WHERE id = ? AND org_id = ?', (req.params as any).id, o.orgId)
    if (!r) throw new HttpError(404, 'NOT_FOUND', 'Release not found.')
    const targets = all("SELECT t.*, s.name FROM release_targets t JOIN screens s ON s.id = t.screen_id WHERE t.release_id = ? AND t.status IN ('pending','failed') AND s.desired_generation = t.generation AND s.status = 'active'", r.id)
    for (const t of targets) {
      run("INSERT INTO commands (id, org_id, screen_id, action, payload_json, state, requested_by, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?,?)",
        uuid(), o.orgId, t.screen_id, 'sync_now', JSON.stringify({ releaseId: r.id }), 'queued', ctx.userId, nowIso(), new Date(Date.now() + 10 * 60000).toISOString())
    }
    audit(o.orgId, 'user', ctx.userId, 'release.retry', 'release', r.id, `Sync requested for ${targets.length} screen(s) on release v${r.version_no}.`)
    return { ok: true, queued: targets.length }
  })

  app.post('/api/v1/releases/:id/rollback', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'releases.rollback')
    const r = get('SELECT * FROM releases WHERE id = ? AND org_id = ?', (req.params as any).id, o.orgId)
    if (!r) throw new HttpError(404, 'NOT_FOUND', 'Release not found.')
    const b = req.body as any
    const targets = all('SELECT t.*, s.status AS screen_status, s.location_id FROM release_targets t JOIN screens s ON s.id = t.screen_id WHERE t.release_id = ?', r.id)
      .filter((t: any) => t.screen_status === 'active' && inLocationScope(o, t.location_id))
      .filter((t: any) => !Array.isArray(b?.screenIds) || b.screenIds.length === 0 || b.screenIds.includes(t.screen_id))
    if (targets.length === 0) throw new HttpError(422, 'NO_TARGETS', 'No active screens in this release can receive the rollback.')
    return tx(() => {
      const versionNo = (get('SELECT COALESCE(MAX(version_no), 0) AS v FROM releases WHERE org_id = ?', o.orgId)?.v || 0) + 1
      const releaseId = uuid(); const now = nowIso()
      run("INSERT INTO releases (id, org_id, version_no, actor_id, source, source_json, rollback_of, status, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
        releaseId, o.orgId, versionNo, ctx.userId, 'rollback', JSON.stringify({ rolledBackFrom: { id: r.id, versionNo: r.version_no } }), r.id, 'published', now)
      for (const t of targets) {
        const screen = get('SELECT * FROM screens WHERE id = ?', t.screen_id)
        const old = parseJson<any>(t.manifest_json, {})
        const generation = Math.max(screen.desired_generation || 0, get('SELECT COALESCE(MAX(generation), 0) AS g FROM release_targets WHERE screen_id = ?', screen.id)?.g || 0) + 1
        const manifest = { ...old, generation, releaseId, releaseVersion: versionNo, issuedAt: now }
        const hash = sha256hex(JSON.stringify(manifest))
        run('INSERT INTO release_targets (id, org_id, release_id, screen_id, generation, manifest_json, manifest_hash, status, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
          uuid(), o.orgId, releaseId, screen.id, generation, JSON.stringify(manifest), hash, 'pending', now)
        run('UPDATE screens SET desired_release_id = ?, desired_generation = ?, updated_at = ? WHERE id = ?', releaseId, generation, now, screen.id)
      }
      audit(o.orgId, 'user', ctx.userId, 'release.rollback', 'release', releaseId, `Rolled back to the content of v${r.version_no} as new release v${versionNo} for ${targets.length} screen(s).`, { rollbackOf: r.id, screenIds: targets.map((t: any) => t.screen_id) })
      return { ok: true, releaseId, versionNo, targetCount: targets.length }
    })
  })
}
