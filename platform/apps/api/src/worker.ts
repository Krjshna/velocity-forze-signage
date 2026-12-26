// In-process background worker. In a scaled deployment this moves to a separate
// process/queue (BullMQ + Redis); the database state machine is the same.
import { all, get, run, parseJson } from './db.ts'
import { uuid, nowIso } from './util.ts'
import { audit, notify, notifyRole, orgSettings } from './auth.ts'
import { compileRelease, screensAffectedByItems } from './release.ts'

let timer: NodeJS.Timeout | null = null

export function runWorkerTick() {
  const now = nowIso()
  const settingsCache = new Map<string, Record<string, any>>()
  const settingsFor = (orgId: string) => {
    if (!settingsCache.has(orgId)) settingsCache.set(orgId, orgSettings(orgId))
    return settingsCache.get(orgId)!
  }

  // 1. Restore timed availability flags.
  const due = all('SELECT * FROM menu_items WHERE available_until IS NOT NULL AND available_until <= ? AND available_until_superseded = 0', now)
  for (const item of due) {
    const locId: string | null = item.available_until_location_id || null
    if (locId) {
      run('UPDATE menu_item_overrides SET available = 1, updated_by = ?, updated_at = ? WHERE item_id = ? AND location_id = ?', 'system', now, item.id, locId)
    } else {
      run('UPDATE menu_items SET available = 1 WHERE id = ?', item.id)
    }
    run('UPDATE menu_items SET available_until = NULL, available_until_location_id = NULL, row_version = row_version + 1, updated_at = ? WHERE id = ?', now, item.id)
    const affected = screensAffectedByItems(item.org_id, [item.id], locId ? [locId] : null)
    let releaseId: string | null = null
    if (affected.length > 0) releaseId = compileRelease(item.org_id, null, 'availability_restore', affected, { itemId: item.id, locationId: locId, actorType: 'system' }).id
    audit(item.org_id, 'system', null, 'menu.availability_restored', 'menu_item', item.id, `Timed availability ended for “${item.name}”; item is available again.`, { itemId: item.id, locationId: locId, releaseId })
    notifyRole(item.org_id, ['owner'], 'availability', `“${item.name}” is available again`, 'The timed unavailable period ended automatically.', '/app/menus/change')
  }

  // 2. Offline alerts.
  const screens = all("SELECT s.*, o.name AS org_name FROM screens s JOIN organisations o ON o.id = s.org_id WHERE s.status = 'active'")
  for (const s of screens) {
    const thresholdMin = settingsFor(s.org_id).offlineAlertMinutes || 3
    const thresholdMs = thresholdMin * 60000
    const dedup = `offline:${s.id}`
    const existing = get('SELECT * FROM alerts WHERE org_id = ? AND dedup_key = ?', s.org_id, dedup)
    const last = s.last_seen_at ? Date.parse(s.last_seen_at) : null
    const created = Date.parse(s.created_at)
    const isOffline = last != null ? (Date.now() - last > thresholdMs) : (Date.now() - created > thresholdMs)
    if (isOffline) {
      if (existing && existing.state === 'open') {
        run('UPDATE alerts SET last_at = ? WHERE id = ?', now, existing.id)
      } else if (existing) {
        run("UPDATE alerts SET state = 'open', first_at = ?, last_at = ?, message = ? WHERE id = ?", now, now, `${s.name} has not checked in for over ${thresholdMin} minutes.`, existing.id)
        notifyRole(s.org_id, ['owner', 'admin', 'technician'], 'screen_offline', `Screen offline: ${s.name}`, `No connection for over ${thresholdMin} minutes. Playback continues from the local cache.`, `/app/screens/${s.id}`, undefined)
      } else {
        run('INSERT INTO alerts (id, org_id, screen_id, type, severity, state, message, dedup_key, first_at, last_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
          uuid(), s.org_id, s.id, 'offline', 'warning', 'open', last == null ? `${s.name} has never connected after pairing.` : `${s.name} has not checked in for over ${thresholdMin} minutes.`, dedup, now, now)
        notifyRole(s.org_id, ['owner', 'admin', 'technician'], 'screen_offline', `Screen offline: ${s.name}`, `No connection for over ${thresholdMin} minutes. Playback continues from the local cache.`, `/app/screens/${s.id}`)
        audit(s.org_id, 'system', null, 'alert.opened', 'screen', s.id, `Offline alert opened for “${s.name}”.`)
      }
    } else if (existing && existing.state !== 'resolved') {
      run("UPDATE alerts SET state = 'resolved', last_at = ? WHERE id = ?", now, existing.id)
      audit(s.org_id, 'system', null, 'alert.resolved', 'screen', s.id, `Offline alert resolved for “${s.name}”.`)
    }
  }

  // 3. Expire stale pairing sessions, commands and alerts housekeeping.
  run("UPDATE pairing_sessions SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?", now)
  run("UPDATE commands SET state = 'expired', completed_at = ? WHERE state IN ('queued') AND expires_at <= ?", now, now)
  // 4. Purge sync alerts for retired screens.
  run("UPDATE alerts SET state = 'resolved' WHERE type = 'offline' AND screen_id IN (SELECT id FROM screens WHERE status = 'retired') AND state != 'resolved'")
}

export function startWorker() {
  if (timer) return
  timer = setInterval(() => {
    try { runWorkerTick() } catch (err) { console.error('[worker] tick failed', err) }
  }, 30_000)
  timer.unref?.()
  try { runWorkerTick() } catch (err) { console.error('[worker] initial tick failed', err) }
}
