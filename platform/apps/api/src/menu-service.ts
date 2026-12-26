import { all, get, run, tx, parseJson } from './db.ts'
import { uuid, nowIso, sha256hex, randomToken, HttpError, isValidTime, isValidDateKey, isValidTimezone } from './util.ts'
import { audit, notify, notifyRole, requirePermission, type AuthContext } from './auth.ts'
import { compileRelease, screensAffectedByItems, screensAffectedByMenuVersions, effectiveItemsForLocation, validatePlaylistVersion, buildPlaylistData } from './release.ts'
import { DIRECT_PUBLISH_ROLES, can, type Permission } from '../../../packages/shared/src/index.ts'

// ---------- Menu data changes (availability & price) ----------

export function applyAvailability(orgId: string, actorId: string, itemId: string, locationId: string | null, available: boolean, reason: string, untilMinutes?: number | null) {
  const item = get("SELECT * FROM menu_items WHERE id = ? AND org_id = ? AND status = 'active'", itemId, orgId)
  if (!item) throw new HttpError(404, 'NOT_FOUND', 'Menu item not found.')
  if (locationId && !get('SELECT id FROM locations WHERE id = ? AND org_id = ?', locationId, orgId)) throw new HttpError(404, 'NOT_FOUND', 'Outlet not found.')
  const now = nowIso()
  const until = (!available && untilMinutes && untilMinutes > 0) ? new Date(Date.now() + Math.min(untilMinutes, 7 * 24 * 60) * 60000).toISOString() : null
  return tx(() => {
    if (locationId) {
      const ov = get('SELECT * FROM menu_item_overrides WHERE item_id = ? AND location_id = ?', itemId, locationId)
      if (ov) run('UPDATE menu_item_overrides SET available = ?, updated_by = ?, updated_at = ? WHERE id = ?', available ? 1 : 0, actorId, now, ov.id)
      else run('INSERT INTO menu_item_overrides (id, org_id, item_id, location_id, available, updated_by, updated_at) VALUES (?,?,?,?,?,?,?)', uuid(), orgId, itemId, locationId, available ? 1 : 0, actorId, now)
    } else {
      run('UPDATE menu_items SET available = ? WHERE id = ?', available ? 1 : 0, itemId)
    }
    run('UPDATE menu_items SET available_until = ?, available_until_location_id = ?, available_until_superseded = 0, row_version = row_version + 1, updated_at = ? WHERE id = ?',
      until, until ? (locationId || '') : null, now, itemId)
    const locFilter = locationId ? [locationId] : null
    const affected = screensAffectedByItems(orgId, [itemId], locFilter)
    let releaseId: string | null = null
    if (affected.length > 0) {
      releaseId = compileRelease(orgId, actorId, 'availability', affected, { itemId, locationId, available, until, reason }).id
    }
    audit(orgId, 'user', actorId, 'menu.availability_changed', 'menu_item', itemId, `Item “${item.name}” marked ${available ? 'available' : 'unavailable'}${locationId ? ' at one outlet' : ''}.`, { itemId, locationId, available, until, reason, affectedScreenIds: affected, releaseId })
    return { itemId, locationId, available, until, affectedScreenIds: affected, releaseId }
  })
}

export function applyPrice(orgId: string, actorId: string, itemId: string, locationId: string | null, priceMinor: number, reason: string, opts: { approvalId?: string | null } = {}) {
  const item = get("SELECT * FROM menu_items WHERE id = ? AND org_id = ? AND status = 'active'", itemId, orgId)
  if (!item) throw new HttpError(404, 'NOT_FOUND', 'Menu item not found.')
  if (!Number.isInteger(priceMinor) || priceMinor < 0 || priceMinor > 10_000_000_000) throw new HttpError(422, 'VALIDATION_ERROR', 'Enter a valid price.')
  if (locationId && !get('SELECT id FROM locations WHERE id = ? AND org_id = ?', locationId, orgId)) throw new HttpError(404, 'NOT_FOUND', 'Outlet not found.')
  const effBefore = effectiveItemsForLocation(orgId, locationId).find((i) => i.id === itemId)
  const oldPrice = locationId ? (get('SELECT price_minor FROM menu_item_overrides WHERE item_id = ? AND location_id = ?', itemId, locationId)?.price_minor ?? null) : item.price_minor
  const now = nowIso()
  return tx(() => {
    if (locationId) {
      const ov = get('SELECT * FROM menu_item_overrides WHERE item_id = ? AND location_id = ?', itemId, locationId)
      if (ov) run('UPDATE menu_item_overrides SET price_minor = ?, updated_by = ?, updated_at = ? WHERE id = ?', priceMinor, actorId, now, ov.id)
      else run('INSERT INTO menu_item_overrides (id, org_id, item_id, location_id, price_minor, updated_by, updated_at) VALUES (?,?,?,?,?,?,?)', uuid(), orgId, itemId, locationId, priceMinor, actorId, now)
    } else {
      run('UPDATE menu_items SET price_minor = ?, row_version = row_version + 1, updated_at = ? WHERE id = ?', priceMinor, now, itemId)
      // Clear location price overrides that no longer differ? Keep explicit overrides intact.
    }
    run('INSERT INTO price_history (id, org_id, item_id, old_price_minor, new_price_minor, location_id, actor_id, approval_id, reason, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      uuid(), orgId, itemId, oldPrice, priceMinor, locationId, actorId, opts.approvalId || null, reason || '', now)
    audit(orgId, 'user', actorId, 'menu.price_changed', 'menu_item', itemId, `Price of “${item.name}” changed to ${(priceMinor / 100).toFixed(2)}${locationId ? ' at one outlet' : ''}.`, { itemId, locationId, oldPriceMinor: oldPrice, newPriceMinor: priceMinor, effectiveBefore: effBefore?.priceMinor, reason, approvalId: opts.approvalId || null })
    const locFilter = locationId ? [locationId] : null
    const affected = screensAffectedByItems(orgId, [itemId], locFilter)
    let releaseId: string | null = null
    if (affected.length > 0) releaseId = compileRelease(orgId, actorId, 'price', affected, { itemId, locationId, priceMinor, reason, approvalId: opts.approvalId || null }).id
    return { itemId, locationId, priceMinor, oldPriceMinor: oldPrice, affectedScreenIds: affected, releaseId }
  })
}

// ---------- Approvals ----------

export function createApproval(orgId: string, requesterId: string, type: string, title: string, summary: string, payload: any, targetScreenIds: string[] = []) {
  const id = uuid()
  run('INSERT INTO approval_requests (id, org_id, type, title, summary, payload_json, target_screen_ids_json, requester_id, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    id, orgId, type, title, summary, JSON.stringify(payload), JSON.stringify([...new Set(targetScreenIds)]), requesterId, 'pending', nowIso())
  audit(orgId, 'user', requesterId, 'approval.submitted', 'approval', id, `Approval requested: ${title}`, { type, targetScreenIds })
  const approvers = all("SELECT user_id FROM memberships WHERE org_id = ? AND status = 'active' AND role IN ('owner','franchise_owner') AND user_id != ?", orgId, requesterId)
  for (const a of approvers) notify(orgId, a.user_id, 'approval', `Approval needed: ${title}`, summary, `/app/approvals?focus=${id}`)
  return id
}

export function canApprove(role: string | null) { return !!role && can(role, 'content.approve') }

// ---------- Direct publish actions (used by routes and approvals) ----------

export function approveVersionRows(orgId: string, playlistVersionId: string, actorId: string) {
  const ver = get('SELECT * FROM playlist_versions WHERE id = ? AND org_id = ?', playlistVersionId, orgId)
  if (!ver) throw new HttpError(404, 'NOT_FOUND', 'Playlist version not found.')
  const now = nowIso()
  run("UPDATE playlist_versions SET state = 'approved', approved_by = ?, approved_at = ? WHERE id = ?", actorId, now, ver.id)
  run('UPDATE playlists SET latest_approved_version_id = ?, updated_at = ? WHERE id = ?', ver.id, now, ver.playlist_id)
  const entries = parseJson<any[]>(ver.entries_json, [])
  for (const e of entries) {
    if (e.type === 'design') {
      const dv = get('SELECT * FROM design_versions WHERE id = ? AND org_id = ?', e.designVersionId, orgId)
      if (dv && dv.state !== 'approved') {
        run("UPDATE design_versions SET state = 'approved', approved_by = ?, approved_at = ? WHERE id = ?", actorId, now, dv.id)
        run('UPDATE designs SET latest_approved_version_id = ?, draft_version_id = ?, updated_at = ? WHERE id = ?', dv.id, dv.id, now, dv.design_id)
      }
    } else if (e.type === 'menu') {
      const mv = get('SELECT * FROM menu_versions WHERE id = ? AND org_id = ?', e.menuVersionId, orgId)
      if (mv && mv.state !== 'approved') {
        run("UPDATE menu_versions SET state = 'approved', approved_by = ?, approved_at = ? WHERE id = ?", actorId, now, mv.id)
        run('UPDATE menus SET latest_approved_version_id = ?, draft_version_id = ?, updated_at = ? WHERE id = ?', mv.id, mv.id, now, mv.menu_id)
      }
    }
  }
}

export function publishPlaylist(orgId: string, actorId: string, playlistId: string, versionId: string, targetScreenIds: string[], makeDefault = true, opts: { approvalId?: string } = {}) {
  const pl = get("SELECT * FROM playlists WHERE id = ? AND org_id = ? AND archived_at IS NULL", playlistId, orgId)
  if (!pl) throw new HttpError(404, 'NOT_FOUND', 'Playlist not found.')
  const ver = get('SELECT * FROM playlist_versions WHERE id = ? AND org_id = ? AND playlist_id = ?', versionId, orgId, playlistId)
  if (!ver) throw new HttpError(404, 'NOT_FOUND', 'Playlist version not found.')
  const errors = validatePlaylistVersion(orgId, ver)
  if (errors.length > 0) throw new HttpError(422, 'CONTENT_INVALID', errors.join(' '), { errors })
  if (!Array.isArray(targetScreenIds) || targetScreenIds.length === 0) throw new HttpError(422, 'NO_TARGETS', 'Choose at least one screen.')
  const screens = targetScreenIds.map((id) => get("SELECT * FROM screens WHERE id = ? AND org_id = ? AND status = 'active'", id, orgId))
  if (screens.some((s) => !s)) throw new HttpError(404, 'SCREEN_NOT_FOUND', 'One or more target screens were not found.')
  return tx(() => {
    approveVersionRows(orgId, versionId, actorId)
    for (const s of screens as any[]) {
      if (makeDefault) run('UPDATE screens SET default_playlist_id = ?, default_playlist_version_id = ?, updated_at = ? WHERE id = ?', playlistId, versionId, nowIso(), s.id)
    }
    const release = compileRelease(orgId, actorId, 'playlist_publish', screens.map((s: any) => s.id), { playlistId, versionId, makeDefault, approvalId: opts.approvalId || null })
    audit(orgId, 'user', actorId, 'playlist.published', 'playlist', playlistId, `Playlist “${pl.name}” v${ver.version_no} published to ${screens.length} screen(s).`, { playlistId, versionId, releaseId: release.id, targetScreenIds: screens.map((s: any) => s.id) })
    return release
  })
}

export type ScheduleInput = {
  id?: string; name: string; timezone: string; startDate: string; endDate: string | null; weekdays: number[]
  startTime: string; endTime: string; recurrence: 'weekly' | 'daily' | 'interval' | 'once'; intervalDays: number | null
  anchorDate: string | null; priority: number; playlistIds: string[]; targetScreenIds: string[]
}

export function validateScheduleInput(orgId: string, raw: any): ScheduleInput {
  const name = String(raw?.name || '').trim()
  if (!name) throw new HttpError(422, 'VALIDATION_ERROR', 'Schedule name is required.', { field: 'name' })
  const timezone = String(raw?.timezone || '').trim()
  if (!isValidTimezone(timezone)) throw new HttpError(422, 'VALIDATION_ERROR', 'Select a valid timezone.', { field: 'timezone' })
  const startDate = String(raw?.startDate || '')
  if (!isValidDateKey(startDate)) throw new HttpError(422, 'VALIDATION_ERROR', 'Start date is invalid.', { field: 'startDate' })
  const endDate = raw?.endDate ? String(raw.endDate) : null
  if (endDate && (!isValidDateKey(endDate) || endDate < startDate)) throw new HttpError(422, 'VALIDATION_ERROR', 'End date must be on or after the start date.', { field: 'endDate' })
  const startTime = String(raw?.startTime || '')
  const endTime = String(raw?.endTime || '')
  if (!isValidTime(startTime) || !isValidTime(endTime)) throw new HttpError(422, 'VALIDATION_ERROR', 'Start and end times must use HH:MM.', { field: 'startTime' })
  if (startTime === endTime) throw new HttpError(422, 'VALIDATION_ERROR', 'Start and end time cannot be the same. For a full-day window use 00:00 to 23:59 or 00:00 to 00:00.', { field: 'endTime' })
  const recurrence = ['weekly', 'daily', 'interval', 'once'].includes(raw?.recurrence) ? raw.recurrence : 'weekly'
  const weekdays = Array.isArray(raw?.weekdays) ? [...new Set(raw.weekdays.map(Number).filter((n: number) => Number.isInteger(n) && n >= 0 && n <= 6))].sort() : []
  if (recurrence === 'weekly' && weekdays.length === 0) throw new HttpError(422, 'VALIDATION_ERROR', 'Choose at least one weekday.', { field: 'weekdays' })
  let intervalDays: number | null = null
  let anchorDate: string | null = null
  if (recurrence === 'interval') {
    intervalDays = Number(raw?.intervalDays)
    if (!Number.isInteger(intervalDays) || intervalDays < 1 || intervalDays > 60) throw new HttpError(422, 'VALIDATION_ERROR', 'Repeat interval must be between 1 and 60 days.', { field: 'intervalDays' })
    anchorDate = raw?.anchorDate ? String(raw.anchorDate) : startDate
    if (!isValidDateKey(anchorDate)) throw new HttpError(422, 'VALIDATION_ERROR', 'Anchor date is invalid.', { field: 'anchorDate' })
  }
  const priority = Math.max(0, Math.min(100, Number(raw?.priority ?? 10) || 0))
  const playlistIds: string[] = Array.isArray(raw?.playlistIds) ? [...new Set(raw.playlistIds.map(String))] : []
  if (playlistIds.length === 0) throw new HttpError(422, 'VALIDATION_ERROR', 'Choose at least one published playlist.', { field: 'playlistIds' })
  for (const pid of playlistIds) {
    const pl = get("SELECT * FROM playlists WHERE id = ? AND org_id = ? AND archived_at IS NULL", pid, orgId)
    if (!pl) throw new HttpError(404, 'PLAYLIST_NOT_FOUND', 'A selected playlist was not found.')
    if (!pl.latest_approved_version_id) throw new HttpError(422, 'PLAYLIST_NOT_PUBLISHED', `Playlist “${pl.name}” has no approved version. Publish it first.`, { field: 'playlistIds' })
  }
  const targetScreenIds: string[] = Array.isArray(raw?.targetScreenIds) ? [...new Set(raw.targetScreenIds.map(String))] : []
  if (targetScreenIds.length === 0) throw new HttpError(422, 'VALIDATION_ERROR', 'Choose at least one target screen.', { field: 'targetScreenIds' })
  for (const sid of targetScreenIds) {
    if (!get("SELECT id FROM screens WHERE id = ? AND org_id = ? AND status = 'active'", sid, orgId)) throw new HttpError(404, 'SCREEN_NOT_FOUND', 'A target screen was not found.')
  }
  return { id: raw?.id ? String(raw.id) : undefined, name: name.slice(0, 160), timezone, startDate, endDate, weekdays, startTime, endTime, recurrence, intervalDays, anchorDate, priority, playlistIds, targetScreenIds }
}

export function saveSchedule(orgId: string, actorId: string, input: ScheduleInput, opts: { approvalId?: string } = {}) {
  const now = nowIso()
  return tx(() => {
    let id = input.id || null
    let oldTargets: string[] = []
    if (id) {
      const existing = get('SELECT * FROM schedules WHERE id = ? AND org_id = ? AND archived_at IS NULL', id, orgId)
      if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Schedule not found.')
      oldTargets = parseJson<string[]>(existing.target_screen_ids_json, [])
      run(`UPDATE schedules SET name=?, timezone=?, start_date=?, end_date=?, weekdays_json=?, start_time=?, end_time=?, recurrence=?, interval_days=?, anchor_date=?, priority=?, playlist_ids_json=?, target_screen_ids_json=?, status='approved', version_no = version_no + 1, updated_at=? WHERE id=?`,
        input.name, input.timezone, input.startDate, input.endDate, JSON.stringify(input.weekdays), input.startTime, input.endTime, input.recurrence, input.intervalDays, input.anchorDate, input.priority, JSON.stringify(input.playlistIds), JSON.stringify(input.targetScreenIds), now, id)
    } else {
      id = uuid()
      run(`INSERT INTO schedules (id, org_id, name, timezone, start_date, end_date, weekdays_json, start_time, end_time, recurrence, interval_days, anchor_date, priority, playlist_ids_json, target_screen_ids_json, status, version_no, created_by, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id, orgId, input.name, input.timezone, input.startDate, input.endDate, JSON.stringify(input.weekdays), input.startTime, input.endTime, input.recurrence, input.intervalDays, input.anchorDate, input.priority, JSON.stringify(input.playlistIds), JSON.stringify(input.targetScreenIds), 'approved', 1, actorId, now, now)
    }
    const affected = [...new Set([...input.targetScreenIds, ...oldTargets])].filter((sid) => !!get("SELECT id FROM screens WHERE id = ? AND org_id = ? AND status = 'active'", sid, orgId))
    const release = compileRelease(orgId, actorId, 'schedule_publish', affected, { scheduleId: id, approvalId: opts.approvalId || null })
    audit(orgId, 'user', actorId, 'schedule.published', 'schedule', id, `Schedule “${input.name}” saved and published to ${affected.length} screen(s).`, { scheduleId: id, releaseId: release.id })
    return { scheduleId: id, release }
  })
}

export function archiveSchedule(orgId: string, actorId: string, scheduleId: string) {
  const s = get('SELECT * FROM schedules WHERE id = ? AND org_id = ? AND archived_at IS NULL', scheduleId, orgId)
  if (!s) throw new HttpError(404, 'NOT_FOUND', 'Schedule not found.')
  const targets = parseJson<string[]>(s.target_screen_ids_json, []).filter((sid) => !!get("SELECT id FROM screens WHERE id = ? AND org_id = ? AND status = 'active'", sid, orgId))
  return tx(() => {
    run('UPDATE schedules SET archived_at = ?, updated_at = ? WHERE id = ?', nowIso(), nowIso(), s.id)
    let release: any = null
    if (targets.length > 0) release = compileRelease(orgId, actorId, 'schedule_removed', targets, { scheduleId })
    audit(orgId, 'user', actorId, 'schedule.archived', 'schedule', scheduleId, `Schedule “${s.name}” removed.`, { releaseId: release?.id || null })
    return { ok: true, releaseId: release?.id || null }
  })
}

export function approveMenuVersion(orgId: string, actorId: string, menuId: string, versionId: string, opts: { approvalId?: string } = {}) {
  const mv = get('SELECT * FROM menu_versions WHERE id = ? AND org_id = ? AND menu_id = ?', versionId, orgId, menuId)
  if (!mv) throw new HttpError(404, 'NOT_FOUND', 'Menu version not found.')
  const now = nowIso()
  return tx(() => {
    run("UPDATE menu_versions SET state = 'approved', approved_by = ?, approved_at = ? WHERE id = ?", actorId, now, mv.id)
    run('UPDATE menus SET latest_approved_version_id = ?, draft_version_id = ?, updated_at = ? WHERE id = ?', mv.id, mv.id, now, menuId)
    const affected = screensAffectedByMenuVersions(orgId, [mv.id])
    let release: any = null
    if (affected.length > 0) release = compileRelease(orgId, actorId, 'menu_publish', affected, { menuId, versionId, approvalId: opts.approvalId || null })
    audit(orgId, 'user', actorId, 'menu.published', 'menu', menuId, `Menu version approved${release ? ` and sent to ${affected.length} screen(s)` : ''}.`, { menuId, versionId, releaseId: release?.id || null })
    return { ok: true, releaseId: release?.id || null, affectedScreenIds: affected }
  })
}

export function approveDesignVersion(orgId: string, actorId: string, designId: string, versionId: string) {
  const dv = get('SELECT * FROM design_versions WHERE id = ? AND org_id = ? AND design_id = ?', versionId, orgId, designId)
  if (!dv) throw new HttpError(404, 'NOT_FOUND', 'Design version not found.')
  const now = nowIso()
  run("UPDATE design_versions SET state = 'approved', approved_by = ?, approved_at = ? WHERE id = ?", actorId, now, dv.id)
  run('UPDATE designs SET latest_approved_version_id = ?, draft_version_id = ?, updated_at = ? WHERE id = ?', dv.id, dv.id, now, designId)
  audit(orgId, 'user', actorId, 'design.approved', 'design', designId, 'Design version approved.')
  return { ok: true }
}

export function canDirectPublish(role: string | null, permission: Permission) {
  return !!role && can(role, permission) && DIRECT_PUBLISH_ROLES.includes(role)
}
