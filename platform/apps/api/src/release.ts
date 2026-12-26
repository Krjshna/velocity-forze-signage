// Release compiler: resolves playlists, designs, menus, schedules and assets
// into an immutable per-screen manifest.
import { all, get, run, parseJson, tx } from './db.ts'
import { uuid, nowIso, sha256hex, HttpError } from './util.ts'
import { audit, orgSettings } from './auth.ts'
import {
  MANIFEST_SCHEMA, SCENE_SCHEMA,
  type Manifest, type PlaylistData, type PlaylistEntry, type MenuData, type MenuItemData, type Scene, type AssetRef,
  type ScheduleRule,
} from '../../../packages/shared/src/index.ts'

export type EffectiveItem = {
  id: string; categoryId: string; name: string; description: string; priceMinor: number; currency: string
  imageAssetId: string | null; available: boolean; availableUntil: string | null; sortOrder: number
  basePriceMinor: number; baseAvailable: boolean; hasOverride: boolean; mealPeriod: string | null; rowVersion: number; status: string
}

export function effectiveItemsForLocation(orgId: string, locationId: string | null): EffectiveItem[] {
  const org = get('SELECT currency FROM organisations WHERE id = ?', orgId)
  const items = all('SELECT * FROM menu_items WHERE org_id = ? AND status = ?', orgId, 'active')
  const overrides = locationId
    ? all('SELECT * FROM menu_item_overrides WHERE org_id = ? AND location_id = ?', orgId, locationId)
    : []
  const ovByItem = new Map(overrides.map((o: any) => [o.item_id, o]))
  return items.map((it: any) => {
    const ov: any = ovByItem.get(it.id)
    return {
      id: it.id,
      categoryId: it.category_id,
      name: ov?.name ?? it.name,
      description: ov?.description ?? it.description,
      priceMinor: ov?.price_minor ?? it.price_minor,
      currency: it.currency || org?.currency || 'INR',
      imageAssetId: it.image_asset_id || null,
      available: (ov?.available == null ? it.available : ov.available) === 1,
      availableUntil: it.available_until,
      sortOrder: it.sort_order,
      basePriceMinor: it.price_minor,
      baseAvailable: it.available === 1,
      hasOverride: !!ov && (ov.price_minor != null || ov.available != null || ov.name != null || ov.description != null),
      mealPeriod: it.meal_period,
      rowVersion: it.row_version,
      status: it.status,
    }
  })
}

export function buildMenuData(orgId: string, menuVersionId: string, locationId: string | null): MenuData | null {
  const ver = get('SELECT * FROM menu_versions WHERE id = ? AND org_id = ?', menuVersionId, orgId)
  if (!ver) return null
  const menu = get('SELECT * FROM menus WHERE id = ? AND org_id = ?', ver.menu_id, orgId)
  if (!menu) return null
  const cfg = parseJson<any>(ver.config_json, {})
  const categories = all('SELECT * FROM categories WHERE org_id = ? ORDER BY sort_order, created_at', orgId)
  const catOrder = new Map<string, number>(categories.map((c: any, i: number) => [c.id, i]))
  const baseItems = effectiveItemsForLocation(orgId, locationId)
  const wantCats: string[] = Array.isArray(cfg.categoryIds) ? cfg.categoryIds : []
  const wantItems: string[] = Array.isArray(cfg.itemIds) ? cfg.itemIds : []
  let pool = baseItems.filter((it) => (wantCats.length === 0 || wantCats.includes(it.categoryId)) && (wantItems.length === 0 || wantItems.includes(it.id)))
  if (wantItems.length > 0 && cfg.orderBySelection) {
    const order = new Map(wantItems.map((id, i) => [id, i]))
    pool = pool.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
  } else {
    pool = pool.sort((a, b) => ((catOrder.get(a.categoryId) ?? 99) - (catOrder.get(b.categoryId) ?? 99)) || (a.sortOrder - b.sortOrder) || a.name.localeCompare(b.name))
  }
  const usedCatIds = [...new Set(pool.map((i) => i.categoryId))]
  const cats = categories.filter((c: any) => usedCatIds.includes(c.id))
    .sort((a: any, b: any) => (catOrder.get(a.id) ?? 0) - (catOrder.get(b.id) ?? 0))
    .map((c: any) => ({ id: c.id, name: c.name }))
  const items: MenuItemData[] = pool.map((it) => {
    let img = it.imageAssetId
    if (img && !get('SELECT id FROM assets WHERE id = ? AND org_id = ? AND status = ?', img, orgId, 'ready')) img = null
    return {
      id: it.id, name: it.name, description: it.description, priceMinor: it.priceMinor,
      available: it.available, imageAssetId: img, categoryId: it.categoryId,
    }
  })
  return {
    menuVersionId: ver.id, menuId: menu.id, name: menu.name,
    title: cfg.title || menu.name,
    currency: cfg.currency || pool[0]?.currency || 'INR',
    orientation: (cfg.orientation || menu.orientation || 'landscape') as 'landscape' | 'portrait',
    template: cfg.template || menu.template || 'classic-dark',
    unavailablePolicy: cfg.unavailablePolicy || 'strike',
    unavailableLabel: cfg.unavailableLabel || 'Unavailable',
    categories: cats, items,
  }
}

export function getApprovedVersionId(table: 'playlists' | 'menus' | 'designs', id: string, orgId: string): string | null {
  const row = get(`SELECT latest_approved_version_id FROM ${table} WHERE id = ? AND org_id = ?`, id, orgId)
  return row?.latest_approved_version_id ?? null
}

export function buildPlaylistData(orgId: string, playlistVersionId: string | null): PlaylistData | null {
  if (!playlistVersionId) return null
  const ver = get('SELECT * FROM playlist_versions WHERE id = ? AND org_id = ?', playlistVersionId, orgId)
  if (!ver) return null
  const pl = get('SELECT * FROM playlists WHERE id = ? AND org_id = ?', ver.playlist_id, orgId)
  if (!pl) return null
  const entries = parseJson<PlaylistEntry[]>(ver.entries_json, [])
  return {
    id: pl.id, versionId: ver.id, versionNo: ver.version_no, name: pl.name,
    orientation: (pl.orientation || 'landscape') as 'landscape' | 'portrait',
    transition: (ver.transition === 'fade' ? 'fade' : 'cut'),
    entries: entries.filter((e) => e.durationMs > 0),
  }
}

export function validatePlaylistVersion(orgId: string, version: any): string[] {
  const errors: string[] = []
  const entries = parseJson<PlaylistEntry[]>(version.entries_json, [])
  if (entries.length === 0) return ['Playlist has no items. Add at least one item.']
  if (entries.length > 100) errors.push('Playlist has more than 100 items.')
  for (const e of entries) {
    if (!e.id || !e.type) { errors.push('Playlist contains a malformed item.'); continue }
    if (!(e.durationMs > 0) || e.durationMs > 24 * 3600 * 1000) errors.push(`Item ${e.id} has an invalid duration.`)
    if (e.type === 'image' || e.type === 'video') {
      const asset = get('SELECT * FROM assets WHERE id = ? AND org_id = ?', e.assetId, orgId)
      if (!asset || asset.status !== 'ready') errors.push(`Media item is missing or not ready (${e.assetId}).`)
      else if (asset.archived_at) errors.push(`Media "${asset.name}" is archived.`)
    } else if (e.type === 'design') {
      const d = get('SELECT dv.* FROM design_versions dv WHERE dv.id = ? AND dv.org_id = ?', e.designVersionId, orgId)
      if (!d) errors.push(`Design item is missing (${e.designVersionId}).`)
    } else if (e.type === 'menu') {
      const m = get('SELECT mv.* FROM menu_versions mv WHERE mv.id = ? AND mv.org_id = ?', e.menuVersionId, orgId)
      if (!m) errors.push(`Menu item is missing (${e.menuVersionId}).`)
      else {
        const cfg = parseJson<any>(m.config_json, {})
        const md = buildMenuData(orgId, m.id, null)
        if (!md || md.items.length === 0) errors.push('A linked menu has no available items.')
        if (cfg && Array.isArray(cfg.itemIds) && cfg.itemIds.length > 0 && md && cfg.itemIds.some((id: string) => !md.items.some((i) => i.id === id))) {
          errors.push('A linked menu references an archived item.')
        }
      }
    }
  }
  return errors
}

function collectPlaylistRefs(playlist: PlaylistData, ref: {
  designs: Record<string, Scene>; menus: Record<string, MenuData>; assetIds: Set<string>; menuVersions: Set<string>
}, orgId: string, locationId: string) {
  for (const e of playlist.entries) {
    if (e.type === 'image' || e.type === 'video') ref.assetIds.add(e.assetId)
    else if (e.type === 'design') {
      if (!ref.designs[e.designVersionId]) {
        const dv = get('SELECT * FROM design_versions WHERE id = ? AND org_id = ?', e.designVersionId, orgId)
        if (dv) {
          const scene = parseJson<Scene>(dv.scene_json, { schema: SCENE_SCHEMA, width: 1920, height: 1080, background: { type: 'color', color: '#000' }, layers: [] })
          ref.designs[e.designVersionId] = scene
          for (const layer of scene.layers || []) {
            if (layer.type === 'image' && layer.assetId) ref.assetIds.add(layer.assetId)
            if (layer.type === 'text' && layer.binding?.menuVersionId) ref.menuVersions.add(layer.binding.menuVersionId)
          }
        }
      }
    } else if (e.type === 'menu') ref.menuVersions.add(e.menuVersionId)
  }
}

function assetRef(row: any): AssetRef {
  return { id: row.id, kind: row.kind, sha256: row.sha256, sizeBytes: row.size_bytes, mime: row.mime, name: row.name, width: row.width, height: row.height, durationMs: row.duration_ms }
}

/** Build the full manifest for a screen. Pure read; caller assigns release id/generation. */
export function buildManifestForScreen(screen: any, releaseId: string, releaseVersion: number, generation: number): { manifest: Manifest; hash: string } {
  const orgId = screen.org_id
  const location = get('SELECT * FROM locations WHERE id = ?', screen.location_id)
  const ref = { designs: {} as Record<string, Scene>, menus: {} as Record<string, MenuData>, assetIds: new Set<string>(), menuVersions: new Set<string>() }
  const playlistsByVersion: Record<string, PlaylistData> = {}
  let audioPolicy: { mode: 'video_only' | 'mute_all'; volume: number } = { mode: 'video_only', volume: 0.8 }

  let defaultPlaylist: PlaylistData | null = null
  if (screen.default_playlist_version_id) {
    const ver = get('SELECT * FROM playlist_versions WHERE id = ? AND org_id = ?', screen.default_playlist_version_id, orgId)
    if (ver) {
      defaultPlaylist = buildPlaylistData(orgId, ver.id)
      if (defaultPlaylist) {
        collectPlaylistRefs(defaultPlaylist, ref, orgId, screen.location_id)
        playlistsByVersion[defaultPlaylist.versionId] = defaultPlaylist
        const ap = parseJson<any>(ver.audio_policy_json, null)
        if (ap?.mode) audioPolicy = { mode: ap.mode === 'mute_all' ? 'mute_all' : 'video_only', volume: Math.min(1, Math.max(0, Number(ap.volume ?? 0.8))) }
      }
    }
  }

  const schedules: Manifest['schedules'] = []
  const schedRows = all('SELECT * FROM schedules WHERE org_id = ? AND archived_at IS NULL AND status = ? ORDER BY priority DESC, created_at', orgId, 'approved')
  for (const s of schedRows) {
    const targetIds = parseJson<string[]>(s.target_screen_ids_json, [])
    if (!targetIds.includes(screen.id)) continue
    const plIds = parseJson<string[]>(s.playlist_ids_json, [])
    const combinedEntries: PlaylistEntry[] = []
    let firstPlId = ''
    let firstPlVerId = ''
    let name = s.name
    for (const pid of plIds) {
      const pl = get('SELECT * FROM playlists WHERE id = ? AND org_id = ?', pid, orgId)
      if (!pl || !pl.latest_approved_version_id) continue
      const pd = buildPlaylistData(orgId, pl.latest_approved_version_id)
      if (!pd) continue
      if (!firstPlId) { firstPlId = pl.id; firstPlVerId = pd.versionId; name = s.name }
      combinedEntries.push(...pd.entries)
      playlistsByVersion[pd.versionId] = pd
    }
    if (combinedEntries.length === 0) continue
    const plData: PlaylistData = {
      id: firstPlId, versionId: firstPlVerId, versionNo: 1, name: s.name,
      orientation: (screen.orientation || 'landscape') as 'landscape' | 'portrait', transition: 'cut', entries: combinedEntries,
    }
    collectPlaylistRefs(plData, ref, orgId, screen.location_id)
    const rule: ScheduleRule = {
      timezone: s.timezone, startDate: s.start_date, endDate: s.end_date || null,
      weekdays: parseJson<number[]>(s.weekdays_json, []), startTime: s.start_time, endTime: s.end_time,
      recurrence: s.recurrence, intervalDays: s.interval_days ?? undefined, anchorDate: s.anchor_date ?? undefined,
      priority: s.priority ?? 10,
    }
    schedules.push({ id: s.id, name: name, rule, playlist: plData })
  }

  for (const mvId of ref.menuVersions) {
    const md = buildMenuData(orgId, mvId, screen.location_id)
    if (md) {
      ref.menus[mvId] = md
      for (const it of md.items) if (it.imageAssetId) ref.assetIds.add(it.imageAssetId)
    }
  }

  const assets: Record<string, AssetRef> = {}
  for (const aid of ref.assetIds) {
    const a = get('SELECT * FROM assets WHERE id = ? AND org_id = ? AND status = ?', aid, orgId, 'ready')
    if (a && !a.archived_at) assets[aid] = assetRef(a)
  }
  // Drop references to assets that are no longer available so players and renderers can flag them.
  for (const pl of Object.values(playlistsByVersion)) {
    pl.entries = pl.entries.filter((e) => e.type === 'design' || e.type === 'menu' || !!assets[(e as any).assetId])
  }

  const manifest: Manifest = {
    schema: MANIFEST_SCHEMA, generation, releaseId, releaseVersion, issuedAt: nowIso(),
    screen: { id: screen.id, name: screen.name, orientation: (screen.orientation || 'landscape') as 'landscape' | 'portrait', locationName: location?.name || '' },
    defaultPlaylist, schedules, designs: ref.designs, menus: ref.menus, playlists: playlistsByVersion, assets,
    audioPolicy, config: { orientation: (screen.orientation || 'landscape') as 'landscape' | 'portrait', orientationMode: (screen.orientation_mode || 'fixed') as any },
  }
  const hash = sha256hex(JSON.stringify(manifest))
  return { manifest, hash }
}

export function nextReleaseVersion(orgId: string): number {
  const row = get('SELECT COALESCE(MAX(version_no), 0) AS v FROM releases WHERE org_id = ?', orgId)
  return (row?.v || 0) + 1
}

export function nextScreenGeneration(screenId: string, currentDesired: number): number {
  const row = get('SELECT COALESCE(MAX(generation), 0) AS g FROM release_targets WHERE screen_id = ?', screenId)
  return Math.max(currentDesired || 0, row?.g || 0) + 1
}

/** Create a release for the given screen ids. Manifests are compiled per screen. */
export function compileRelease(orgId: string, actorId: string | null, source: string, screenIds: string[], sourceJson: any = {}, opts: { rollbackOf?: string; actorType?: string } = {}) {
  const unique = [...new Set(screenIds)]
  if (unique.length === 0) throw new HttpError(422, 'NO_TARGETS', 'Select at least one screen.')
  return tx(() => {
    const screens = unique.map((id) => get("SELECT * FROM screens WHERE id = ? AND org_id = ? AND status = 'active'", id, orgId))
    if (screens.some((s) => !s)) throw new HttpError(404, 'SCREEN_NOT_FOUND', 'One or more target screens were not found in this organisation.')
    const versionNo = nextReleaseVersion(orgId)
    const releaseId = uuid()
    const createdAt = nowIso()
    run('INSERT INTO releases (id, org_id, version_no, actor_id, source, source_json, rollback_of, status, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      releaseId, orgId, versionNo, actorId, source, JSON.stringify(sourceJson), opts.rollbackOf || null, 'published', createdAt)
    for (const screen of screens as any[]) {
      const generation = nextScreenGeneration(screen.id, screen.desired_generation)
      const { manifest, hash } = buildManifestForScreen(screen, releaseId, versionNo, generation)
      run('INSERT INTO release_targets (id, org_id, release_id, screen_id, generation, manifest_json, manifest_hash, status, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
        uuid(), orgId, releaseId, screen.id, generation, JSON.stringify(manifest), hash, 'pending', createdAt)
      run('UPDATE screens SET desired_release_id = ?, desired_generation = ?, updated_at = ? WHERE id = ?', releaseId, generation, createdAt, screen.id)
    }
    audit(orgId, opts.actorType || 'user', actorId, 'release.published', 'release', releaseId, `Release v${versionNo} compiled for ${screens.length} screen(s) (${source}).`, { screenIds: unique, source, versionNo, rollbackOf: opts.rollbackOf })
    return { id: releaseId, versionNo, targetCount: screens.length, createdAt }
  })
}

export type ManifestRef = { type: 'image' | 'video' | 'design' | 'menu'; label: string; assetId?: string; scene?: Scene; menu?: MenuData; durationMs?: number }

export function manifestIncludesItem(manifest: Manifest, itemIds: Set<string>): boolean {
  for (const menu of Object.values(manifest.menus || {})) {
    if (menu.items.some((i) => itemIds.has(i.id))) return true
  }
  for (const scene of Object.values(manifest.designs || {})) {
    for (const layer of scene.layers || []) {
      if (layer.type === 'text' && layer.binding && itemIds.has(layer.binding.itemId)) return true
    }
  }
  return false
}

export function manifestIncludesMenuVersion(manifest: Manifest, menuVersionIds: Set<string>): boolean {
  for (const id of Object.keys(manifest.menus || {})) if (menuVersionIds.has(id)) return true
  for (const scene of Object.values(manifest.designs || {})) {
    for (const layer of scene.layers || []) {
      if (layer.type === 'text' && layer.binding && menuVersionIds.has(layer.binding.menuVersionId)) return true
    }
  }
  return false
}

/** Screens whose current desired manifest references one of the given menu items. */
export function screensAffectedByItems(orgId: string, itemIds: string[], locationIds: string[] | null = null): string[] {
  const set = new Set(itemIds)
  const screens = all("SELECT * FROM screens WHERE org_id = ? AND status = 'active' AND desired_generation > 0", orgId)
  const out: string[] = []
  for (const s of screens) {
    if (locationIds && !locationIds.includes(s.location_id)) continue
    const t = get('SELECT manifest_json FROM release_targets WHERE screen_id = ? AND generation = ?', s.id, s.desired_generation)
    if (!t) continue
    const manifest = parseJson<Manifest>(t.manifest_json, null as any)
    if (manifest && manifestIncludesItem(manifest, set)) out.push(s.id)
  }
  return out
}

export function screensAffectedByMenuVersions(orgId: string, menuVersionIds: string[], locationIds: string[] | null = null): string[] {
  const set = new Set(menuVersionIds)
  const screens = all("SELECT * FROM screens WHERE org_id = ? AND status = 'active' AND desired_generation > 0", orgId)
  const out: string[] = []
  for (const s of screens) {
    if (locationIds && !locationIds.includes(s.location_id)) continue
    const t = get('SELECT manifest_json FROM release_targets WHERE screen_id = ? AND generation = ?', s.id, s.desired_generation)
    if (!t) continue
    const manifest = parseJson<Manifest>(t.manifest_json, null as any)
    if (manifest && manifestIncludesMenuVersion(manifest, set)) out.push(s.id)
  }
  return out
}

export function previewForManifest(manifest: Manifest | null): { items: ManifestRef[]; defaultPlaylistName: string | null } {
  if (!manifest) return { items: [], defaultPlaylistName: null }
  const items: ManifestRef[] = []
  const pl = manifest.defaultPlaylist || manifest.schedules[0]?.playlist || null
  if (pl) {
    for (const e of pl.entries.slice(0, 12)) {
      if (e.type === 'image' || e.type === 'video') {
        const a = manifest.assets[e.assetId]
        if (a) items.push({ type: e.type, label: a.name, assetId: e.assetId, durationMs: e.durationMs })
      } else if (e.type === 'design') {
        const scene = manifest.designs[e.designVersionId]
        if (scene) items.push({ type: 'design', label: 'Design', scene, durationMs: e.durationMs })
      } else if (e.type === 'menu') {
        const menu = manifest.menus[e.menuVersionId]
        if (menu) items.push({ type: 'menu', label: menu.title || menu.name, menu, durationMs: e.durationMs })
      }
    }
  }
  return { items, defaultPlaylistName: pl?.name || null }
}

export type ScreenStatus = {
  connection: 'online' | 'offline' | 'never_connected'
  delivery: 'no_content' | 'applied' | 'syncing' | 'update_pending' | 'attention'
  label: string
  lastSeenAt: string | null
  secondsSinceSeen: number | null
  needsAttention: boolean
}

export function screenStatus(screen: any, settings: Record<string, any>): ScreenStatus {
  const now = Date.now()
  const last = screen.last_seen_at ? Date.parse(screen.last_seen_at) : null
  const since = last ? Math.max(0, Math.round((now - last) / 1000)) : null
  const connection = since == null ? 'never_connected' : since <= (settings.offlineThresholdSeconds || 90) ? 'online' : 'offline'
  let delivery: ScreenStatus['delivery'] = 'no_content'
  let needsAttention = false
  if (screen.desired_generation > 0 && screen.applied_generation >= screen.desired_generation) delivery = 'applied'
  else if (screen.desired_generation > 0) {
    const sync = parseJson<any>(screen.sync_json, {})
    if (sync.lastError) { delivery = 'attention'; needsAttention = true }
    else if (connection === 'online') delivery = 'syncing'
    else delivery = 'update_pending'
  }
  const labels: Record<string, string> = {
    no_content: 'No content published', applied: 'Up to date', syncing: 'Syncing', update_pending: 'Update pending', attention: 'Needs attention',
  }
  let label = labels[delivery]
  if (connection === 'never_connected') label = 'Never connected'
  if (delivery === 'applied' && connection === 'offline') label = 'Up to date (offline)'
  return { connection, delivery, label, lastSeenAt: screen.last_seen_at || null, secondsSinceSeen: since, needsAttention }
}

export function settingsFor(orgId: string) { return orgSettings(orgId) }
