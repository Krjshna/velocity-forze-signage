import type { FastifyInstance } from 'fastify'
import { all, get, run, tx, parseJson } from '../db.ts'
import { HttpError, uuid, nowIso, requireString, optionalString } from '../util.ts'
import { requireAuth, requirePermission, requireOrg, audit, notify, orgSettings, inLocationScope, type AuthContext } from '../auth.ts'
import { parsePriceInput } from '../../../../packages/shared/src/index.ts'
import { buildMenuData, effectiveItemsForLocation, screensAffectedByItems, compileRelease } from '../release.ts'
import {
  applyAvailability, applyPrice, createApproval, approveMenuVersion, canDirectPublish,
  approveVersionRows,
} from '../menu-service.ts'

function orgCurrency(orgId: string): string {
  return get('SELECT currency FROM organisations WHERE id = ?', orgId)?.currency || 'INR'
}

function parsePriceField(b: any, currency: string): number {
  if (b?.priceMinor !== undefined) {
    const n = Number(b.priceMinor)
    if (!Number.isInteger(n) || n < 0) throw new HttpError(422, 'VALIDATION_ERROR', 'Enter a valid price (zero or more, up to 2 decimals).', { field: 'price' })
    return n
  }
  const parsed = parsePriceInput(String(b?.price ?? ''), currency)
  if (parsed == null || parsed < 0) throw new HttpError(422, 'VALIDATION_ERROR', 'Enter a valid price (zero or more, up to 2 decimals).', { field: 'price' })
  return parsed
}

function normalizeMenuConfig(orgId: string, raw: any) {
  const cfg = raw && typeof raw === 'object' ? raw : {}
  const categories = all('SELECT id FROM categories WHERE org_id = ?', orgId).map((c: any) => c.id)
  const items = all("SELECT id, category_id FROM menu_items WHERE org_id = ? AND status = 'active'", orgId)
  const itemById = new Map<string, any>(items.map((i: any) => [i.id, i]))
  const categoryIds = Array.isArray(cfg.categoryIds) ? [...new Set(cfg.categoryIds.map(String))].filter((id) => categories.includes(id)) : []
  const itemIds = Array.isArray(cfg.itemIds) ? [...new Set(cfg.itemIds.map(String))].filter((id) => itemById.has(id)) : []
  const policy = ['strike', 'dim', 'hide'].includes(cfg.unavailablePolicy) ? cfg.unavailablePolicy : 'strike'
  const label = optionalString(cfg.unavailableLabel, 40) || 'Unavailable'
  return {
    title: optionalString(cfg.title, 120),
    template: optionalString(cfg.template, 60) || 'classic-dark',
    currency: orgCurrency(orgId),
    unavailablePolicy: policy,
    unavailableLabel: label,
    categoryIds,
    itemIds,
    orderBySelection: !!cfg.orderBySelection,
  }
}

export default async function menuRoutes(app: FastifyInstance) {
  // ---------- Catalogue ----------
  app.get('/api/v1/menus/catalogue', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'menus.read')
    const q = req.query as any
    const locationId = q.locationId && q.locationId !== 'all' ? String(q.locationId) : null
    if (locationId && !get('SELECT id FROM locations WHERE id = ? AND org_id = ?', locationId, o.orgId)) throw new HttpError(404, 'NOT_FOUND', 'Outlet not found.')
    const categories = all('SELECT * FROM categories WHERE org_id = ? ORDER BY sort_order, created_at', o.orgId).map((c: any) => ({ id: c.id, name: c.name, sortOrder: c.sort_order }))
    const eff = effectiveItemsForLocation(o.orgId, locationId)
    const base = new Map(all('SELECT * FROM menu_items WHERE org_id = ?', o.orgId).map((i: any) => [i.id, i]))
    const items = eff.map((it) => {
      const b: any = base.get(it.id)
      return {
        id: it.id, categoryId: it.categoryId, name: it.name, description: it.description,
        priceMinor: it.priceMinor, currency: it.currency, imageAssetId: it.imageAssetId,
        available: it.available, availableUntil: it.availableUntil, mealPeriod: it.mealPeriod,
        sortOrder: it.sortOrder, rowVersion: it.rowVersion, updatedAt: b?.updated_at || null,
        baseName: b?.name, basePriceMinor: b?.price_minor, baseAvailable: b?.available === 1, hasOverride: it.hasOverride,
        previewUrl: it.imageAssetId ? `/api/v1/assets/${it.imageAssetId}/file` : null,
      }
    })
    const menus = all("SELECT m.*, (SELECT COUNT(*) FROM menu_versions mv WHERE mv.menu_id = m.id) AS version_count FROM menus m WHERE m.org_id = ? AND m.status = 'active' ORDER BY m.updated_at DESC", o.orgId).map((m: any) => {
      const draft = m.draft_version_id ? get('SELECT * FROM menu_versions WHERE id = ?', m.draft_version_id) : null
      return {
        id: m.id, name: m.name, orientation: m.orientation, template: m.template, updatedAt: m.updated_at,
        draftVersionId: m.draft_version_id, draftState: draft?.state || null, draftVersionNo: draft?.version_no || null,
        latestApprovedVersionId: m.latest_approved_version_id, versionCount: m.version_count,
        config: draft ? parseJson(draft.config_json, {}) : {},
      }
    })
    const pendingPrice = all("SELECT * FROM approval_requests WHERE org_id = ? AND type = 'price_change' AND status = 'pending'", o.orgId).map((a: any) => ({ id: a.id, ...parseJson(a.payload_json, {}), requesterId: a.requester_id, createdAt: a.created_at, title: a.title }))
    return { categories, items, menus, pendingPrice, locationId, currency: orgCurrency(o.orgId) }
  })

  app.post('/api/v1/menus/categories', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'menus.edit')
    const name = requireString((req.body as any)?.name, 'Category name', 80)
    const id = uuid()
    const max = get('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories WHERE org_id = ?', o.orgId)?.m || 0
    run('INSERT INTO categories (id, org_id, name, sort_order, created_at) VALUES (?,?,?,?,?)', id, o.orgId, name, max + 10, nowIso())
    audit(o.orgId, 'user', ctx.userId, 'menu.category_created', 'category', id, `Category “${name}” created.`)
    return { id }
  })

  app.patch('/api/v1/menus/categories/:id', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'menus.edit')
    const cat = get('SELECT * FROM categories WHERE id = ? AND org_id = ?', (req.params as any).id, o.orgId)
    if (!cat) throw new HttpError(404, 'NOT_FOUND', 'Category not found.')
    const b = req.body as any
    const name = b.name !== undefined ? requireString(b.name, 'Category name', 80) : cat.name
    const sortOrder = b.sortOrder !== undefined ? Number(b.sortOrder) || 0 : cat.sort_order
    run('UPDATE categories SET name = ?, sort_order = ? WHERE id = ?', name, sortOrder, cat.id)
    audit(o.orgId, 'user', ctx.userId, 'menu.category_updated', 'category', cat.id, `Category renamed to “${name}”.`)
    return { ok: true }
  })

  app.post('/api/v1/menus/items', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'menus.edit')
    const b = req.body as any
    const category = get('SELECT * FROM categories WHERE id = ? AND org_id = ?', String(b?.categoryId || ''), o.orgId)
    if (!category) throw new HttpError(422, 'VALIDATION_ERROR', 'Choose a category.', { field: 'categoryId' })
    const name = requireString(b?.name, 'Item name', 120)
    const priceMinor = parsePriceField(b, orgCurrency(o.orgId))
    const imageAssetId = b?.imageAssetId ? String(b.imageAssetId) : null
    if (imageAssetId && !get("SELECT id FROM assets WHERE id = ? AND org_id = ? AND archived_at IS NULL AND kind = 'image'", imageAssetId, o.orgId)) throw new HttpError(422, 'VALIDATION_ERROR', 'Choose a valid image from the media library.', { field: 'imageAssetId' })
    const id = uuid(); const now = nowIso()
    const max = get('SELECT COALESCE(MAX(sort_order), 0) AS m FROM menu_items WHERE org_id = ? AND category_id = ?', o.orgId, category.id)?.m || 0
    run(`INSERT INTO menu_items (id, org_id, category_id, name, description, price_minor, currency, image_asset_id, available, sort_order, meal_period, status, row_version, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, o.orgId, category.id, name, optionalString(b?.description, 600), priceMinor, orgCurrency(o.orgId), imageAssetId, b?.available === false ? 0 : 1, max + 10, optionalString(b?.mealPeriod, 40) || null, 'active', 1, now, now)
    audit(o.orgId, 'user', ctx.userId, 'menu.item_created', 'menu_item', id, `Menu item “${name}” created.`, { priceMinor, categoryId: category.id })
    return { id }
  })

  app.patch('/api/v1/menus/items/:id', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'menus.read')
    const item = get("SELECT * FROM menu_items WHERE id = ? AND org_id = ? AND status = 'active'", (req.params as any).id, o.orgId)
    if (!item) throw new HttpError(404, 'NOT_FOUND', 'Menu item not found.')
    const b = req.body as any
    const hasPrice = b.priceMinor !== undefined || b.price !== undefined
    const canEdit = ctx.permissions.includes('menus.edit')
    if (!canEdit) throw new HttpError(403, 'FORBIDDEN', 'You cannot edit menu items.')
    if (hasPrice && !ctx.permissions.includes('menus.price_apply')) {
      throw new HttpError(403, 'PRICE_APPROVAL_REQUIRED', 'You cannot change prices directly. Use “Propose price change” so an owner can approve it.')
    }
    if (b.rowVersion !== undefined && Number(b.rowVersion) !== item.row_version) {
      throw new HttpError(409, 'STALE_REVISION', 'This item was changed by someone else. Reload the catalogue and try again.')
    }
    return tx(() => {
      const currency = item.currency || orgCurrency(o.orgId)
      const newPrice = hasPrice ? parsePriceField(b, currency) : item.price_minor
      const name = b.name !== undefined ? requireString(b.name, 'Item name', 120) : item.name
      const description = b.description !== undefined ? optionalString(b.description, 600) : item.description
      let categoryId = item.category_id
      if (b.categoryId !== undefined) {
        const cat = get('SELECT id FROM categories WHERE id = ? AND org_id = ?', String(b.categoryId), o.orgId)
        if (!cat) throw new HttpError(422, 'VALIDATION_ERROR', 'Category not found.', { field: 'categoryId' })
        categoryId = cat.id
      }
      let imageAssetId = item.image_asset_id
      if (b.imageAssetId !== undefined) {
        imageAssetId = b.imageAssetId ? String(b.imageAssetId) : null
        if (imageAssetId && !get("SELECT id FROM assets WHERE id = ? AND org_id = ? AND archived_at IS NULL AND kind = 'image'", imageAssetId, o.orgId)) throw new HttpError(422, 'VALIDATION_ERROR', 'Choose a valid image from the media library.', { field: 'imageAssetId' })
      }
      const sortOrder = b.sortOrder !== undefined ? Number(b.sortOrder) || 0 : item.sort_order
      const mealPeriod = b.mealPeriod !== undefined ? (optionalString(b.mealPeriod, 40) || null) : item.meal_period
      const now = nowIso()
      run(`UPDATE menu_items SET name=?, description=?, price_minor=?, category_id=?, image_asset_id=?, sort_order=?, meal_period=?, row_version=row_version+1, updated_at=? WHERE id=?`,
        name, description, newPrice, categoryId, imageAssetId, sortOrder, mealPeriod, now, item.id)
      if (newPrice !== item.price_minor) {
        run('INSERT INTO price_history (id, org_id, item_id, old_price_minor, new_price_minor, location_id, actor_id, approval_id, reason, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
          uuid(), o.orgId, item.id, item.price_minor, newPrice, null, ctx.userId, null, 'Direct edit', now)
        audit(o.orgId, 'user', ctx.userId, 'menu.price_changed', 'menu_item', item.id, `Base price of “${name}” changed.`, { oldPriceMinor: item.price_minor, newPriceMinor: newPrice })
      }
      audit(o.orgId, 'user', ctx.userId, 'menu.item_updated', 'menu_item', item.id, `Menu item “${name}” updated.`)
      const affected = screensAffectedByItems(o.orgId, [item.id])
      const release = affected.length > 0 ? compileRelease(o.orgId, ctx.userId, 'menu_edit', affected, { itemId: item.id }) : null
      return { ok: true, affectedScreenIds: affected, releaseId: release?.id || null, rowVersion: item.row_version + 1, note: affected.length === 0 ? 'Saved. No currently assigned screens use this item.' : undefined }
    })
  })

  app.post('/api/v1/menus/items/:id/archive', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'menus.edit')
    const item = get("SELECT * FROM menu_items WHERE id = ? AND org_id = ? AND status = 'active'", (req.params as any).id, o.orgId)
    if (!item) throw new HttpError(404, 'NOT_FOUND', 'Menu item not found.')
    return tx(() => {
      run("UPDATE menu_items SET status = 'archived', available_until = NULL, row_version = row_version + 1, updated_at = ? WHERE id = ?", nowIso(), item.id)
      audit(o.orgId, 'user', ctx.userId, 'menu.item_archived', 'menu_item', item.id, `Menu item “${item.name}” archived.`)
      const affected = screensAffectedByItems(o.orgId, [item.id])
      let releaseId: string | null = null
      if (affected.length > 0) releaseId = compileRelease(o.orgId, ctx.userId, 'menu_edit', affected, { itemId: item.id, archived: true }).id
      return { ok: true, affectedScreenIds: affected, releaseId }
    })
  })

  app.get('/api/v1/menus/items/:id/history', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'menus.read')
    const item = get('SELECT * FROM menu_items WHERE id = ? AND org_id = ?', (req.params as any).id, o.orgId)
    if (!item) throw new HttpError(404, 'NOT_FOUND', 'Menu item not found.')
    const history = all('SELECT ph.*, u.name AS actor_name, l.name AS location_name FROM price_history ph LEFT JOIN users u ON u.id = ph.actor_id LEFT JOIN locations l ON l.id = ph.location_id WHERE ph.org_id = ? AND ph.item_id = ? ORDER BY ph.created_at DESC LIMIT 50', o.orgId, item.id)
    const auditRows = all("SELECT a.*, u.name AS actor_name FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id WHERE a.org_id = ? AND a.resource_type = 'menu_item' AND a.resource_id = ? ORDER BY a.created_at DESC LIMIT 50", o.orgId, item.id)
    return { item: { id: item.id, name: item.name, priceMinor: item.price_minor, available: item.available === 1 }, history, audit: auditRows.map((a: any) => ({ id: a.id, action: a.action, summary: a.summary, actor: a.actor_name || 'System', createdAt: a.created_at })) }
  })

  // ---------- Quick control: availability ----------
  app.post('/api/v1/menus/availability', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'menus.availability')
    const b = req.body as any
    const itemId = requireString(b?.itemId, 'Menu item', 80)
    const available = !!b?.available
    const item = get("SELECT * FROM menu_items WHERE id = ? AND org_id = ? AND status = 'active'", itemId, o.orgId)
    if (!item) throw new HttpError(404, 'NOT_FOUND', 'Menu item not found.')
    const settings = orgSettings(o.orgId)
    if (!settings.allowStaffAvailability && !['owner', 'franchise_owner'].includes(o.role)) throw new HttpError(403, 'FORBIDDEN', 'Availability control is disabled for your role by organisation policy.')
    let locationId: string | null = b?.locationId ? String(b.locationId) : null
    if (locationId && locationId !== 'all') {
      if (!inLocationScope(o, locationId)) throw new HttpError(403, 'OUT_OF_SCOPE', 'That outlet is outside your assigned scope.')
      if (!get('SELECT id FROM locations WHERE id = ? AND org_id = ?', locationId, o.orgId)) throw new HttpError(404, 'NOT_FOUND', 'Outlet not found.')
    } else {
      locationId = null
    }
    if (!locationId && !canDirectPublish(o.role, 'releases.publish')) {
      if (o.locationIds && o.locationIds.length === 1) locationId = o.locationIds[0]
      else throw new HttpError(422, 'VALIDATION_ERROR', 'Choose one of your outlets for this availability change.', { field: 'locationId' })
    }
    const untilMinutes = b?.untilMinutes ? Number(b.untilMinutes) : null
    if (untilMinutes != null && (!Number.isFinite(untilMinutes) || untilMinutes < 1 || untilMinutes > 7 * 24 * 60)) throw new HttpError(422, 'VALIDATION_ERROR', 'Auto-restore duration must be between 1 minute and 7 days.', { field: 'untilMinutes' })
    const result = applyAvailability(o.orgId, ctx.userId, itemId, locationId, available, optionalString(b?.reason, 200), untilMinutes)
    if (o.role !== 'owner') {
      const locName = locationId ? get('SELECT name FROM locations WHERE id = ?', locationId)?.name : 'all outlets'
      const owners = all("SELECT user_id FROM memberships WHERE org_id = ? AND status = 'active' AND role = 'owner' AND user_id != ?", o.orgId, ctx.userId)
      for (const ow of owners) notify(o.orgId, ow.user_id, 'availability', `“${item.name}” marked ${available ? 'available' : 'unavailable'}`, `Updated by ${ctx.user.name} for ${locName}. ${result.releaseId ? 'Screens will update automatically.' : 'No assigned screens use this item.'}`, '/app/menus/change')
    }
    return { ok: true, status: result.releaseId ? 'published' : 'saved_no_screens', note: result.releaseId ? `Update queued for ${result.affectedScreenIds.length} screen(s).` : 'Availability saved. No currently assigned screens use this item.', ...result }
  })

  // ---------- Price proposal / approval ----------
  app.post('/api/v1/menus/price', async (req) => {
    const ctx = requireAuth(req)
    const o = requireOrg(ctx)
    const b = req.body as any
    const itemId = requireString(b?.itemId, 'Menu item', 80)
    const item = get("SELECT * FROM menu_items WHERE id = ? AND org_id = ? AND status = 'active'", itemId, o.orgId)
    if (!item) throw new HttpError(404, 'NOT_FOUND', 'Menu item not found.')
    let locationId: string | null = b?.locationId && b.locationId !== 'all' ? String(b.locationId) : null
    if (locationId) {
      if (!inLocationScope(o, locationId)) throw new HttpError(403, 'OUT_OF_SCOPE', 'That outlet is outside your assigned scope.')
      if (!get('SELECT id FROM locations WHERE id = ? AND org_id = ?', locationId, o.orgId)) throw new HttpError(404, 'NOT_FOUND', 'Outlet not found.')
    } else if (!canDirectPublish(o.role, 'menus.price_apply')) {
      if (o.locationIds && o.locationIds.length === 1) locationId = o.locationIds[0]
      else throw new HttpError(422, 'VALIDATION_ERROR', 'Choose one of your outlets for this price change.', { field: 'locationId' })
    }
    const priceMinor = parsePriceField(b, item.currency || orgCurrency(o.orgId))
    const reason = optionalString(b?.reason, 300)
    const canApply = ctx.permissions.includes('menus.price_apply')
    if (canApply) {
      const result = applyPrice(o.orgId, ctx.userId, itemId, locationId, priceMinor, reason || 'Direct price update')
      return { status: 'applied', ...result, note: result.releaseId ? `Price updated and queued for ${result.affectedScreenIds.length} screen(s).` : 'Price updated. No currently assigned screens use this item.' }
    }
    if (!ctx.permissions.includes('menus.price_request')) throw new HttpError(403, 'FORBIDDEN', 'You cannot propose price changes.')
    const eff = effectiveItemsForLocation(o.orgId, locationId).find((i) => i.id === itemId)
    const locName = locationId ? get('SELECT name FROM locations WHERE id = ?', locationId)?.name : 'All outlets (base price)'
    const targetScreens = screensAffectedByItems(o.orgId, [itemId], locationId ? [locationId] : null)
    const id = createApproval(
      o.orgId, ctx.userId, 'price_change', `Price change: ${item.name}`,
      `${locName}: ${((eff?.priceMinor ?? item.price_minor) / 100).toFixed(2)} → ${(priceMinor / 100).toFixed(2)} ${item.currency}. ${reason}`,
      { itemId, locationId, priceMinor, reason, oldPriceMinor: eff?.priceMinor ?? item.price_minor, currency: item.currency, affectedScreens: targetScreens, itemName: item.name, locationName: locName, source: 'price_request' },
      targetScreens,
    )
    return { status: 'pending_approval', approvalId: id, note: 'Sent to an owner for approval. The displayed price does not change until it is approved.' }
  })

  // ---------- Menus (Create Menu) ----------
  app.get('/api/v1/menus', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'menus.read')
    const rows = all("SELECT m.*, u.name AS author FROM menus m LEFT JOIN users u ON u.id = m.created_by WHERE m.org_id = ? AND m.status = 'active' ORDER BY m.updated_at DESC", o.orgId)
    const menus = rows.map((m: any) => {
      const draft = m.draft_version_id ? get('SELECT * FROM menu_versions WHERE id = ?', m.draft_version_id) : null
      const config = draft ? parseJson<any>(draft.config_json, {}) : {}
      const data = draft ? buildMenuData(o.orgId, draft.id, null) : null
      return {
        id: m.id, name: m.name, orientation: m.orientation, template: m.template, author: m.author || '—',
        createdAt: m.created_at, updatedAt: m.updated_at,
        draftVersionId: m.draft_version_id, draftVersionNo: draft?.version_no || null, draftState: draft?.state || null,
        latestApprovedVersionId: m.latest_approved_version_id, approved: !!draft && draft.state === 'approved',
        config, itemCount: data?.items.length || 0, categories: data?.categories || [],
        versions: all('SELECT id, version_no, state, created_at, approved_at FROM menu_versions WHERE menu_id = ? ORDER BY version_no DESC', m.id),
      }
    })
    return { menus }
  })

  app.post('/api/v1/menus', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'menus.edit')
    const b = req.body as any
    const name = requireString(b?.name, 'Menu name', 120)
    const orientation = b?.orientation === 'portrait' ? 'portrait' : 'landscape'
    const template = optionalString(b?.template, 60) || 'classic-dark'
    const config = normalizeMenuConfig(o.orgId, { ...(b?.config || {}), template })
    const id = uuid(); const verId = uuid(); const now = nowIso()
    tx(() => {
      run("INSERT INTO menus (id, org_id, name, orientation, template, draft_version_id, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)", id, o.orgId, name, orientation, template, verId, ctx.userId, now, now)
      run("INSERT INTO menu_versions (id, org_id, menu_id, version_no, config_json, state, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)", verId, o.orgId, id, 1, JSON.stringify(config), 'draft', ctx.userId, now)
    })
    audit(o.orgId, 'user', ctx.userId, 'menu.created', 'menu', id, `Menu “${name}” created.`)
    return { id, versionId: verId }
  })

  app.get('/api/v1/menus/:id', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'menus.read')
    const m = get("SELECT * FROM menus WHERE id = ? AND org_id = ? AND status = 'active'", (req.params as any).id, o.orgId)
    if (!m) throw new HttpError(404, 'NOT_FOUND', 'Menu not found.')
    const q = req.query as any
    const locationId = q.locationId && q.locationId !== 'all' ? String(q.locationId) : null
    const draft = m.draft_version_id ? get('SELECT * FROM menu_versions WHERE id = ?', m.draft_version_id) : null
    const versions = all('SELECT id, version_no, state, created_at, approved_by, approved_at FROM menu_versions WHERE menu_id = ? ORDER BY version_no DESC', m.id)
    const data = draft ? buildMenuData(o.orgId, draft.id, locationId) : null
    return {
      id: m.id, name: m.name, orientation: m.orientation, template: m.template, updatedAt: m.updated_at,
      draftVersionId: m.draft_version_id, draftVersionNo: draft?.version_no, draftState: draft?.state,
      latestApprovedVersionId: m.latest_approved_version_id,
      config: draft ? parseJson(draft.config_json, {}) : {}, data, versions,
    }
  })

  app.put('/api/v1/menus/:id', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'menus.edit')
    const m = get("SELECT * FROM menus WHERE id = ? AND org_id = ? AND status = 'active'", (req.params as any).id, o.orgId)
    if (!m) throw new HttpError(404, 'NOT_FOUND', 'Menu not found.')
    const b = req.body as any
    const name = b.name !== undefined ? requireString(b.name, 'Menu name', 120) : m.name
    const orientation = b.orientation ? (b.orientation === 'portrait' ? 'portrait' : 'landscape') : m.orientation
    const template = b.template ? optionalString(b.template, 60) : m.template
    const config = normalizeMenuConfig(o.orgId, { ...(b.config || {}), template })
    const now = nowIso()
    let versionId = m.draft_version_id
    tx(() => {
      const cur = versionId ? get('SELECT * FROM menu_versions WHERE id = ?', versionId) : null
      if (cur && cur.state === 'draft') {
        run('UPDATE menu_versions SET config_json = ? WHERE id = ?', JSON.stringify(config), cur.id)
      } else {
        const max = get('SELECT COALESCE(MAX(version_no), 0) AS m FROM menu_versions WHERE menu_id = ?', m.id)?.m || 0
        versionId = uuid()
        run("INSERT INTO menu_versions (id, org_id, menu_id, version_no, config_json, state, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)", versionId, o.orgId, m.id, max + 1, JSON.stringify(config), 'draft', ctx.userId, now)
        run('UPDATE menus SET draft_version_id = ? WHERE id = ?', versionId, m.id)
      }
      run('UPDATE menus SET name = ?, orientation = ?, template = ?, updated_at = ? WHERE id = ?', name, orientation, template, now, m.id)
    })
    return { ok: true, versionId, config }
  })

  app.post('/api/v1/menus/:id/publish', async (req) => {
    const ctx = requireAuth(req)
    const o = requireOrg(ctx)
    const m = get("SELECT * FROM menus WHERE id = ? AND org_id = ? AND status = 'active'", (req.params as any).id, o.orgId)
    if (!m) throw new HttpError(404, 'NOT_FOUND', 'Menu not found.')
    const b = req.body as any
    const versionId = b?.versionId ? String(b.versionId) : m.draft_version_id
    if (!versionId) throw new HttpError(409, 'NO_VERSION', 'Menu has no saved version.')
    const ver = get('SELECT * FROM menu_versions WHERE id = ? AND menu_id = ? AND org_id = ?', versionId, m.id, o.orgId)
    if (!ver) throw new HttpError(404, 'NOT_FOUND', 'Menu version not found.')
    const md = buildMenuData(o.orgId, ver.id, null)
    if (!md || md.items.length === 0) throw new HttpError(422, 'EMPTY_MENU', 'This menu has no items. Select at least one available item before approving.')
    const direct = canDirectPublish(o.role, 'content.approve') || ctx.permissions.includes('menus.price_apply') && ['owner', 'franchise_owner'].includes(o.role)
    if (direct) {
      if (!ctx.permissions.includes('menus.edit')) throw new HttpError(403, 'FORBIDDEN', 'You cannot publish menus.')
      const result = approveMenuVersion(o.orgId, ctx.userId, m.id, ver.id)
      return { status: 'approved', ...result, note: 'Menu version approved. Add it to a playlist and publish the playlist to show it on screens.' }
    }
    if (!ctx.permissions.includes('menus.edit')) throw new HttpError(403, 'FORBIDDEN', 'You cannot submit menus for approval.')
    const targetScreens = b?.targetScreenIds || []
    const approvalId = createApproval(o.orgId, ctx.userId, 'menu_publish', `Publish menu: ${m.name}`, `Menu “${m.name}” version ${ver.version_no}`, { menuId: m.id, versionId: ver.id }, targetScreens)
    return { status: 'pending_approval', approvalId, note: 'Sent to an owner for approval.' }
  })

  app.post('/api/v1/menus/:id/duplicate', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'menus.edit')
    const m = get("SELECT * FROM menus WHERE id = ? AND org_id = ? AND status = 'active'", (req.params as any).id, o.orgId)
    if (!m) throw new HttpError(404, 'NOT_FOUND', 'Menu not found.')
    const src = m.draft_version_id ? get('SELECT * FROM menu_versions WHERE id = ?', m.draft_version_id) : null
    if (!src) throw new HttpError(409, 'NO_VERSION', 'Menu has no version to copy.')
    const id = uuid(); const verId = uuid(); const now = nowIso()
    const name = `${m.name} (copy)`.slice(0, 120)
    tx(() => {
      run("INSERT INTO menus (id, org_id, name, orientation, template, draft_version_id, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)", id, o.orgId, name, m.orientation, m.template, verId, ctx.userId, now, now)
      run("INSERT INTO menu_versions (id, org_id, menu_id, version_no, config_json, state, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)", verId, o.orgId, id, 1, src.config_json, 'draft', ctx.userId, now)
    })
    return { id }
  })

  // Preview a saved version (approved or draft) with effective outlet values.
  app.get('/api/v1/menus/versions/:versionId/preview', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'menus.read')
    const q = req.query as any
    const locationId = q.locationId && q.locationId !== 'all' ? String(q.locationId) : null
    const ver = get('SELECT * FROM menu_versions WHERE id = ? AND org_id = ?', (req.params as any).versionId, o.orgId)
    if (!ver) throw new HttpError(404, 'NOT_FOUND', 'Menu version not found.')
    const data = buildMenuData(o.orgId, ver.id, locationId)
    if (!data) throw new HttpError(404, 'NOT_FOUND', 'Menu not found.')
    return { data, state: ver.state, versionNo: ver.version_no }
  })
}
