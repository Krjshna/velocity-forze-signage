// Approval execution service: re-validates and then publishes through the same
// direct publish functions used for owner actions.
import { all, get, run, parseJson, tx } from './db.ts'
import { nowIso, HttpError } from './util.ts'
import { audit, notify, orgSettings } from './auth.ts'
import {
  applyAvailability, applyPrice, approveDesignVersion, approveMenuVersion, approveVersionRows,
  publishPlaylist, saveSchedule, validateScheduleInput,
} from './menu-service.ts'
import { compileRelease, screensAffectedByItems, screensAffectedByMenuVersions, effectiveItemsForLocation } from './release.ts'

export function getApprovalContext(approvalId: string, orgId: string) {
  const ap = get('SELECT * FROM approval_requests WHERE id = ? AND org_id = ?', approvalId, orgId)
  if (!ap) throw new HttpError(404, 'NOT_FOUND', 'Approval request not found.')
  return ap
}

export function restrictTargetsToScope(orgId: string, screenIds: string[], locationIds: string[] | null): string[] {
  if (!locationIds) return screenIds
  return screenIds.filter((id) => {
    const s = get('SELECT location_id FROM screens WHERE id = ? AND org_id = ?', id, orgId)
    return s && locationIds.includes(s.location_id)
  })
}

/**
 * Approve a pending request. Returns {ok:true, ...result}. Validation failures mark the request
 * as conflicted (never silently overwrite live content) and throw 409.
 */
export function approveRequest(orgId: string, actorId: string, actorRole: string, actorLocationIds: string[] | null, approvalId: string, comment: string) {
  const ap = getApprovalContext(approvalId, orgId)
  if (ap.status !== 'pending') throw new HttpError(409, 'ALREADY_DECIDED', `This request is already ${ap.status}.`)
  if (ap.requester_id === actorId && actorRole !== 'owner') { /* self-approval not allowed for restricted roles, but franchise_owner holds content.approve; allow within scope */ }
  const payload = parseJson<any>(ap.payload_json, {})
  const targets = parseJson<string[]>(ap.target_screen_ids_json, [])
  if (actorRole !== 'owner' && actorLocationIds) {
    const allowedTargets = restrictTargetsToScope(orgId, targets, actorLocationIds)
    if (allowedTargets.length !== targets.length) {
      markConflict(orgId, ap, actorId, 'This request targets outlets outside your approval scope.')
      throw new HttpError(409, 'APPROVAL_CONFLICT', 'This request targets outlets outside your approval scope.')
    }
  }
  let result: any = {}
  try {
    tx(() => {
      if (ap.type === 'price_change') {
        const itemId = String(payload.itemId || '')
        const locationId = payload.locationId ? String(payload.locationId) : null
        if (actorRole !== 'owner' && actorLocationIds && locationId && !actorLocationIds.includes(locationId)) throw new HttpError(403, 'OUT_OF_SCOPE', 'That outlet is outside your scope.')
        const item = get("SELECT * FROM menu_items WHERE id = ? AND org_id = ? AND status = 'active'", itemId, orgId)
        if (!item) throw new HttpError(409, 'ITEM_UNAVAILABLE', 'The menu item no longer exists.')
        const eff = effectiveItemsForLocation(orgId, locationId).find((i) => i.id === itemId)
        if (eff && eff.priceMinor === Number(payload.priceMinor)) throw new HttpError(409, 'ALREADY_CHANGED', 'The price has already changed to the proposed value. Re-submit if needed.')
        result = applyPrice(orgId, actorId, itemId, locationId, Number(payload.priceMinor), String(payload.reason || ''), { approvalId: ap.id })
      } else if (ap.type === 'playlist_publish') {
        result = publishPlaylist(orgId, actorId, payload.playlistId, payload.versionId, payload.targetScreenIds || [], payload.makeDefault !== false, { approvalId: ap.id })
      } else if (ap.type === 'schedule_publish') {
        const input = validateScheduleInput(orgId, payload)
        // Re-validate playlists are still approved (validateScheduleInput checks).
        result = saveSchedule(orgId, actorId, input, { approvalId: ap.id })
      } else if (ap.type === 'menu_publish') {
        result = approveMenuVersion(orgId, actorId, payload.menuId, payload.versionId, { approvalId: ap.id })
      } else if (ap.type === 'design_publish') {
        result = approveDesignVersion(orgId, actorId, payload.designId, payload.versionId)
      } else {
        throw new HttpError(422, 'UNKNOWN_TYPE', 'Unknown request type.')
      }
      run("UPDATE approval_requests SET status = 'approved', decided_by = ?, decided_at = ?, reason = ? WHERE id = ?", actorId, nowIso(), comment || null, ap.id)
    })
  } catch (err: any) {
    if (err instanceof HttpError && [409, 410, 422].includes(err.status)) {
      markConflict(orgId, ap, actorId, err.message)
      throw new HttpError(409, 'APPROVAL_CONFLICT', err.message)
    }
    throw err
  }
  notify(orgId, ap.requester_id, 'approval', `Approved: ${ap.title}`, comment ? `Approver note: ${comment}` : 'Your request was approved and published to the selected screens.', `/app/releases`)
  audit(orgId, 'user', actorId, 'approval.approved', 'approval', ap.id, `Approved: ${ap.title}`, { type: ap.type, comment })
  return { ok: true, result }
}

function markConflict(orgId: string, ap: any, actorId: string, message: string) {
  run("UPDATE approval_requests SET status = 'conflict', decided_by = ?, decided_at = ?, reason = ? WHERE id = ?", actorId, nowIso(), message, ap.id)
  notify(orgId, ap.requester_id, 'approval', `Needs re-submission: ${ap.title}`, message, `/app/approvals?focus=${ap.id}`)
  audit(orgId, 'user', actorId, 'approval.conflict', 'approval', ap.id, `Approval conflicted: ${message}`)
}

export function rejectRequest(orgId: string, actorId: string, approvalId: string, reason: string) {
  const ap = getApprovalContext(approvalId, orgId)
  if (ap.status !== 'pending') throw new HttpError(409, 'ALREADY_DECIDED', `This request is already ${ap.status}.`)
  if (!reason || reason.trim().length < 3) throw new HttpError(422, 'VALIDATION_ERROR', 'Enter a short reason for rejection.', { field: 'reason' })
  run("UPDATE approval_requests SET status = 'rejected', decided_by = ?, decided_at = ?, reason = ? WHERE id = ?", actorId, nowIso(), reason.trim().slice(0, 1000), ap.id)
  notify(orgId, ap.requester_id, 'approval', `Rejected: ${ap.title}`, reason.trim(), `/app/approvals?focus=${ap.id}`)
  audit(orgId, 'user', actorId, 'approval.rejected', 'approval', ap.id, `Rejected: ${ap.title}`, { reason })
  return { ok: true }
}

export function withdrawRequest(orgId: string, userId: string, approvalId: string) {
  const ap = getApprovalContext(approvalId, orgId)
  if (ap.requester_id !== userId) throw new HttpError(403, 'FORBIDDEN', 'Only the requester can withdraw this request.')
  if (ap.status !== 'pending') throw new HttpError(409, 'ALREADY_DECIDED', `This request is already ${ap.status}.`)
  run("UPDATE approval_requests SET status = 'withdrawn', decided_by = ?, decided_at = ? WHERE id = ?", userId, nowIso(), ap.id)
  audit(orgId, 'user', userId, 'approval.withdrawn', 'approval', ap.id, `Withdrew: ${ap.title}`)
  return { ok: true }
}

export { applyAvailability, screensAffectedByItems, screensAffectedByMenuVersions, compileRelease, orgSettings }
