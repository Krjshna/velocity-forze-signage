import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const serverPath = join(here, '..', 'src', 'server.ts')
const PORT = 8799 + Math.floor(Math.random() * 100)
const BASE = `http://127.0.0.1:${PORT}`

function makeClient() {
  let cookie = ''
  let csrf = ''
  const client = {
    async req(method, path, body, opts = {}) {
      const headers = { ...(opts.headers || {}) }
      if (cookie) headers.cookie = cookie
      if (csrf && !['GET', 'HEAD'].includes(method)) headers['x-csrf-token'] = csrf
      let payload
      if (body instanceof FormData) payload = body
      else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body) }
      const res = await fetch(BASE + path, { method, headers, body: payload })
      const setCookie = res.headers.get('set-cookie')
      if (setCookie) cookie = setCookie.split(';')[0]
      const text = await res.text()
      let json = null
      try { json = text ? JSON.parse(text) : null } catch { json = text }
      return { status: res.status, body: json, text, headers: res.headers }
    },
    setCsrf(c) { csrf = c },
    getCookie() { return cookie },
    setCookie(c) { cookie = c },
  }
  return client
}

// Minimal valid 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

test('Velocity Forze signage end-to-end flow', async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'vf-test-'))
  const proc = spawn(process.execPath, [serverPath], {
    env: { ...process.env, PORT: String(PORT), VF_DATA_DIR: dataDir, VF_STORAGE_DIR: join(dataDir, 'storage'), LOG_LEVEL: 'silent' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  proc.stdout.on('data', (d) => { log += d })
  proc.stderr.on('data', (d) => { log += d })
  t.after(async () => {
    proc.kill()
    await new Promise((r) => setTimeout(r, 300))
    try { rmSync(dataDir, { recursive: true, force: true }) } catch {}
  })
  let up = false
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(BASE + '/api/v1/health'); if (r.ok) { up = true; break } } catch {}
    await new Promise((r) => setTimeout(r, 200))
  }
  assert.ok(up, 'server did not start: ' + log)

  const owner = makeClient()
  // Signup + session
  let r = await owner.req('POST', '/api/v1/auth/signup', { name: 'Asha Owner', email: 'owner@example.test', password: 'password123', orgName: 'Spice Kitchen', locationName: 'Main Outlet' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  owner.setCsrf(r.body.csrfToken)
  r = await owner.req('GET', '/api/v1/me')
  assert.equal(r.status, 200)
  owner.setCsrf(r.body.csrfToken)
  assert.equal(r.body.role, 'owner')
  assert.equal(r.body.organisations, undefined)
  assert.equal(r.body.memberships.length, 1)
  const orgId = r.body.activeOrgId
  const locationId = r.body.locations[0].id
  assert.ok(orgId && locationId)

  // CSRF protection
  r = await fetch(BASE + '/api/v1/menus/categories', { method: 'POST', headers: { cookie: owner.getCookie(), 'content-type': 'application/json' }, body: JSON.stringify({ name: 'No CSRF' }) })
  assert.equal(r.status, 403)

  // Catalogue
  r = await owner.req('POST', '/api/v1/menus/categories', { name: 'Curries' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const categoryId = r.body.id
  r = await owner.req('POST', '/api/v1/menus/items', { categoryId, name: 'Paneer Butter Masala', description: 'Creamy tomato gravy', price: '249', available: true })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const itemId = r.body.id
  r = await owner.req('POST', '/api/v1/menus/items', { categoryId, name: 'Chicken Biryani', price: '12.999' })
  assert.equal(r.status, 422)
  r = await owner.req('POST', '/api/v1/menus/items', { categoryId, name: 'Chicken Biryani', price: '320.50' })
  const biryaniId = r.body.id
  r = await owner.req('GET', `/api/v1/menus/catalogue?locationId=${locationId}`)
  assert.equal(r.body.items.length, 2)
  assert.equal(r.body.items.find((i) => i.id === itemId).priceMinor, 24900)

  // Menu create + approve
  r = await owner.req('POST', '/api/v1/menus', { name: 'All Day Menu', orientation: 'landscape', template: 'classic-dark', config: { title: 'Spice Kitchen', categoryIds: [categoryId], unavailablePolicy: 'strike', unavailableLabel: 'Sold out' } })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const menuId = r.body.id
  const menuVersionId = r.body.versionId
  r = await owner.req('POST', `/api/v1/menus/${menuId}/publish`, {})
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.status, 'approved')

  // Media upload
  const form = new FormData()
  form.append('file', new Blob([PNG], { type: 'image/png' }), 'paneer.png')
  form.append('width', '1'); form.append('height', '1')
  r = await owner.req('POST', '/api/v1/assets', form)
  assert.equal(r.status, 201, JSON.stringify(r.body))
  const assetId = r.body.id
  r = await owner.req('POST', '/api/v1/assets', (() => { const f = new FormData(); f.append('file', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'evil.html'); return f })())
  assert.equal(r.status, 415)
  r = await owner.req('GET', `/api/v1/assets/${assetId}/file`)
  assert.equal(r.status, 200)

  // Design
  r = await owner.req('GET', '/api/v1/templates')
  assert.ok(r.body.templates.length >= 4)
  r = await owner.req('POST', '/api/v1/designs', { name: 'Menu Board', orientation: 'landscape', templateId: 'menu-board-dark', menuVersionId })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const designId = r.body.id
  const designVersionId = r.body.versionId
  r = await owner.req('GET', `/api/v1/designs/${designId}`)
  assert.equal(r.body.draftScene.width, 1920)
  // Add bound price layer
  const scene = r.body.draftScene
  scene.layers.push({ id: 'price1', type: 'text', x: 1500, y: 80, w: 320, h: 90, text: 'Price', fontSize: 56, fontFamily: 'Inter', fontWeight: 700, color: '#f5b942', align: 'right', binding: { menuVersionId, itemId, field: 'price' } })
  r = await owner.req('PUT', `/api/v1/designs/${designId}/draft`, { scene })
  assert.equal(r.status, 200, JSON.stringify(r.body))

  // Playlist
  r = await owner.req('POST', '/api/v1/playlists', { name: 'Lunch Loop', orientation: 'landscape' })
  const playlistId = r.body.id
  const playlistVersionId = r.body.versionId
  r = await owner.req('PUT', `/api/v1/playlists/${playlistId}`, { entries: [
    { id: 'e1', type: 'image', assetId, durationMs: 5000 },
    { id: 'e2', type: 'menu', menuVersionId, durationMs: 12000 },
    { id: 'e3', type: 'design', designVersionId, durationMs: 8000 },
  ] })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.warnings.length, 0, JSON.stringify(r.body.warnings))

  // Device pairing
  const device = makeClient()
  r = await device.req('POST', '/api/v1/device/pairing-sessions', { platform: 'web-test', appVersion: '1.0.0', width: 1920, height: 1080 })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const { pairingSessionId, pollSecret, code } = r.body
  assert.match(code, /^[A-Z2-9]{6}$/)
  // pending poll
  r = await device.req('GET', `/api/v1/device/pairing-sessions/${pairingSessionId}`, undefined, { headers: { 'x-device-secret': pollSecret } })
  assert.equal(r.body.status, 'pending')
  // wrong secret rejected
  r = await device.req('GET', `/api/v1/device/pairing-sessions/${pairingSessionId}`, undefined, { headers: { 'x-device-secret': 'wrong' } })
  assert.equal(r.status, 404)
  // owner claims
  r = await owner.req('POST', '/api/v1/screens/pair', { code, name: 'Counter TV', locationId, orientation: 'landscape' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const screenId = r.body.screenId
  // re-use claim fails
  r = await owner.req('POST', '/api/v1/screens/pair', { code, name: 'Again', locationId })
  assert.equal(r.status, 409)
  // device polls for credential
  r = await device.req('GET', `/api/v1/device/pairing-sessions/${pairingSessionId}`, undefined, { headers: { 'x-device-secret': pollSecret } })
  assert.equal(r.body.status, 'claimed')
  const deviceToken = r.body.deviceToken
  assert.ok(deviceToken)
  const dHeaders = { authorization: `Bearer ${deviceToken}` }
  // second poll never re-sends token
  r = await device.req('GET', `/api/v1/device/pairing-sessions/${pairingSessionId}`, undefined, { headers: { 'x-device-secret': pollSecret } })
  assert.equal(r.body.deviceToken, undefined)

  // Waiting state before publish
  r = await device.req('GET', '/api/v1/device/manifest', undefined, { headers: dHeaders })
  assert.equal(r.body.status, 'waiting')
  r = await device.req('POST', '/api/v1/device/heartbeat', { state: 'waiting_content', appliedGeneration: 0, freeBytes: 1000 }, { headers: dHeaders })
  assert.equal(r.status, 200, JSON.stringify(r.body))

  // Publish playlist to the paired screen
  r = await owner.req('POST', `/api/v1/playlists/${playlistId}/publish`, { versionId: playlistVersionId, targetScreenIds: [screenId], makeDefault: true })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.status, 'published')
  const release1 = r.body.releaseId

  // Device fetches manifest
  r = await device.req('GET', '/api/v1/device/manifest', undefined, { headers: dHeaders })
  assert.equal(r.body.status, 'ok', JSON.stringify(r.body))
  const m1 = r.body.manifest
  assert.equal(m1.schema, 'vf-manifest/1')
  assert.equal(m1.generation, 1)
  assert.ok(m1.assets[assetId])
  assert.equal(m1.menus[menuVersionId].items.find((i) => i.id === itemId).available, true)
  assert.equal(m1.designs[designVersionId].width, 1920)
  assert.equal(m1.defaultPlaylist.entries.length, 3)
  const hash1 = r.body.manifestHash
  // Asset download via device
  r = await fetch(`${BASE}/api/v1/device/assets/${assetId}`, { headers: dHeaders })
  assert.equal(r.status, 200)
  assert.equal((await r.arrayBuffer()).byteLength, PNG.length)
  // no auth -> 401
  r = await fetch(`${BASE}/api/v1/device/assets/${assetId}`)
  assert.equal(r.status, 401)
  // sync verified + applied
  r = await device.req('POST', '/api/v1/device/sync-events', { events: [{ eventUuid: 'ev-1', phase: 'verified', generation: 1, manifestHash: hash1, status: 'ok' }] }, { headers: dHeaders })
  assert.equal(r.status, 200)
  r = await device.req('POST', '/api/v1/device/applied', { generation: 1, manifestHash: hash1 }, { headers: dHeaders })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  // wrong hash rejected
  r = await device.req('POST', '/api/v1/device/applied', { generation: 2, manifestHash: 'bogus' }, { headers: dHeaders })
  assert.equal(r.status, 409)
  // 304 when unchanged
  r = await fetch(`${BASE}/api/v1/device/manifest`, { headers: { ...dHeaders, 'if-none-match': `"${hash1}"` } })
  assert.equal(r.status, 304)
  // heartbeat with current item
  r = await device.req('POST', '/api/v1/device/heartbeat', { state: 'playing', appliedGeneration: 1, currentItem: { type: 'image', label: 'paneer.png', startedAt: new Date().toISOString() }, activeSource: 'default', freeBytes: 900, cacheBytes: 100 }, { headers: dHeaders })
  assert.equal(r.status, 200)
  r = await device.req('POST', '/api/v1/device/playback-events', { events: [{ itemType: 'image', itemLabel: 'paneer.png', eventType: 'started', generation: 1, startedAt: new Date().toISOString() }] }, { headers: dHeaders })
  assert.equal(r.status, 200)
  // Owner sees screen online and up to date
  r = await owner.req('GET', `/api/v1/screens/${screenId}`)
  assert.equal(r.status, 200)
  assert.equal(r.body.screen.statusInfo.connection, 'online')
  assert.equal(r.body.screen.statusInfo.delivery, 'applied')
  assert.equal(r.body.screen.currentItem.label, 'paneer.png')
  assert.equal(r.body.history[0].status, 'applied')

  // Availability toggle (owner): creates new release for affected screens
  r = await owner.req('POST', '/api/v1/menus/availability', { itemId, locationId, available: false, reason: 'Sold out' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.affectedScreenIds.length, 1)
  const release2 = r.body.releaseId
  assert.ok(release2)
  r = await device.req('GET', '/api/v1/device/manifest', undefined, { headers: dHeaders })
  assert.equal(r.body.manifest.generation, 2)
  assert.equal(r.body.manifest.menus[menuVersionId].items.find((i) => i.id === itemId).available, false)
  const hash2 = r.body.manifestHash
  await device.req('POST', '/api/v1/device/applied', { generation: 2, manifestHash: hash2 }, { headers: dHeaders })
  // Restore
  r = await owner.req('POST', '/api/v1/menus/availability', { itemId, locationId, available: true })
  assert.equal(r.status, 200)
  r = await device.req('GET', '/api/v1/device/manifest', undefined, { headers: dHeaders })
  assert.equal(r.body.manifest.generation, 3)
  const hash3 = r.body.manifestHash
  await device.req('POST', '/api/v1/device/applied', { generation: 3, manifestHash: hash3 }, { headers: dHeaders })

  // Invite an outlet manager
  r = await owner.req('POST', '/api/v1/members/invite', { email: 'manager@example.test', role: 'admin', locationIds: [locationId] })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const inviteToken = r.body.token
  const manager = makeClient()
  r = await manager.req('POST', `/api/v1/invites/${inviteToken}/accept`, { name: 'Ravi Manager', password: 'password123' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  r = await manager.req('GET', '/api/v1/me')
  manager.setCsrf(r.body.csrfToken)
  assert.equal(r.body.role, 'admin')
  const managerOrgId = r.body.activeOrgId

  // Manager toggles availability immediately (no approval)
  r = await manager.req('POST', '/api/v1/menus/availability', { itemId: biryaniId, locationId, available: false, reason: 'Sold out' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.ok(r.body.releaseId)
  // Owner gets a notification
  r = await owner.req('GET', '/api/v1/notifications')
  assert.ok(r.body.notifications.some((n) => n.type === 'availability'))
  r = await manager.req('POST', '/api/v1/menus/availability', { itemId: biryaniId, locationId, available: true })
  assert.equal(r.status, 200)
  // Manager cannot change price directly -> pending approval
  r = await manager.req('POST', '/api/v1/menus/price', { itemId, locationId, price: '279', reason: 'Weekend rate' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.status, 'pending_approval')
  const approvalId = r.body.approvalId
  // price unchanged in catalogue
  r = await manager.req('GET', `/api/v1/menus/catalogue?locationId=${locationId}`)
  assert.equal(r.body.items.find((i) => i.id === itemId).priceMinor, 24900)
  // Manager cannot approve
  r = await manager.req('POST', `/api/v1/approvals/${approvalId}/approve`, {})
  assert.equal(r.status, 403)
  // Owner approves
  r = await owner.req('POST', `/api/v1/approvals/${approvalId}/approve`, { comment: 'OK' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.result.priceMinor, 27900)
  r = await manager.req('GET', `/api/v1/menus/catalogue?locationId=${locationId}`)
  assert.equal(r.body.items.find((i) => i.id === itemId).priceMinor, 27900)
  // device gets new manifest with updated price
  r = await device.req('GET', '/api/v1/device/manifest', undefined, { headers: dHeaders })
  assert.equal(r.body.manifest.menus[menuVersionId].items.find((i) => i.id === itemId).priceMinor, 27900)
  const hash4 = r.body.manifestHash
  const gen4 = r.body.manifest.generation
  await device.req('POST', '/api/v1/device/applied', { generation: gen4, manifestHash: hash4 }, { headers: dHeaders })
  // duplicate approval rejected
  r = await owner.req('POST', `/api/v1/approvals/${approvalId}/approve`, {})
  assert.equal(r.status, 409)

  // Manager edits a new playlist draft and submits for approval
  r = await manager.req('PUT', `/api/v1/playlists/${playlistId}`, { entries: [{ id: 'e1', type: 'image', assetId, durationMs: 7000 }] })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const mgrVersionId = r.body.versionId
  r = await manager.req('POST', `/api/v1/playlists/${playlistId}/publish`, { versionId: mgrVersionId, targetScreenIds: [screenId] })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.status, 'pending_approval')
  const plApprovalId = r.body.approvalId
  // Device still gets old approved version (unchanged count 3)
  r = await device.req('GET', '/api/v1/device/manifest', undefined, { headers: dHeaders })
  assert.equal(r.body.manifest.defaultPlaylist.entries.length, 3)
  // Approve playlist -> release with 1 entry
  r = await owner.req('POST', `/api/v1/approvals/${plApprovalId}/approve`, {})
  assert.equal(r.status, 200, JSON.stringify(r.body))
  r = await device.req('GET', '/api/v1/device/manifest', undefined, { headers: dHeaders })
  assert.equal(r.body.manifest.defaultPlaylist.entries.length, 1)
  const hash5 = r.body.manifestHash
  const gen5 = r.body.manifest.generation
  await device.req('POST', '/api/v1/device/applied', { generation: gen5, manifestHash: hash5 }, { headers: dHeaders })

  // Schedules: owner publishes schedule
  r = await owner.req('POST', '/api/v1/schedules', {
    name: 'Lunch window', timezone: 'Asia/Kolkata', startDate: '2026-01-01', endDate: null, weekdays: [1, 2, 3, 4, 5],
    startTime: '11:00', endTime: '15:00', recurrence: 'weekly', priority: 20, playlistIds: [playlistId], targetScreenIds: [screenId],
  })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.status, 'published')
  const scheduleId = r.body.scheduleId
  r = await device.req('GET', '/api/v1/device/manifest', undefined, { headers: dHeaders })
  assert.equal(r.body.manifest.schedules.length, 1)
  assert.equal(r.body.manifest.schedules[0].playlist.entries.length, 1)
  const hash6 = r.body.manifestHash
  const gen6 = r.body.manifest.generation
  await device.req('POST', '/api/v1/device/applied', { generation: gen6, manifestHash: hash6 }, { headers: dHeaders })
  // Schedule validation conflict preview
  r = await owner.req('POST', '/api/v1/schedules/validate', { name: 'Overlap', timezone: 'Asia/Kolkata', startDate: '2026-01-01', endDate: null, weekdays: [1], startTime: '12:00', endTime: '13:00', recurrence: 'weekly', priority: 5, playlistIds: [playlistId], targetScreenIds: [screenId] })
  assert.equal(r.status, 200)
  assert.ok(r.body.conflicts.length >= 1)
  assert.ok(r.body.occurrences.length >= 1)

  // Command: sync now, device picks it up and reports result
  r = await owner.req('POST', `/api/v1/screens/${screenId}/commands`, { action: 'sync_now' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const commandId = r.body.commandId
  r = await owner.req('POST', `/api/v1/screens/${screenId}/commands`, { action: 'shell_exec' })
  assert.equal(r.status, 422)
  r = await device.req('GET', '/api/v1/device/commands', undefined, { headers: dHeaders })
  assert.equal(r.body.commands.length, 1)
  assert.equal(r.body.commands[0].action, 'sync_now')
  r = await device.req('POST', `/api/v1/device/commands/${commandId}/result`, { ok: true, result: { synced: true } }, { headers: dHeaders })
  assert.equal(r.status, 200)

  // Rollback to release1 content (3 entries) -> new release with higher version
  r = await owner.req('POST', `/api/v1/releases/${release1}/rollback`, {})
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.ok(r.body.versionNo > gen6)
  r = await device.req('GET', '/api/v1/device/manifest', undefined, { headers: dHeaders })
  assert.equal(r.body.manifest.defaultPlaylist.entries.length, 3)
  await device.req('POST', '/api/v1/device/applied', { generation: r.body.manifest.generation, manifestHash: r.body.manifestHash }, { headers: dHeaders })

  // Reports / overview / export
  r = await owner.req('GET', '/api/v1/overview')
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.counts.total, 1)
  assert.equal(r.body.setup.hasApplied, true)
  r = await owner.req('GET', '/api/v1/reports/export?type=device-health')
  assert.equal(r.status, 200)
  assert.match(r.text, /Counter TV/)
  r = await owner.req('GET', '/api/v1/audit?action=release')
  assert.equal(r.status, 200)
  assert.ok(r.body.events.length > 0)
  r = await owner.req('GET', '/api/v1/reports/playback?days=7')
  assert.equal(r.status, 200)
  assert.equal(r.body.summary[0].started, 1)

  // Unpair revokes device access
  r = await owner.req('POST', `/api/v1/screens/${screenId}/unpair`, {})
  assert.equal(r.status, 200)
  r = await device.req('POST', '/api/v1/device/heartbeat', { state: 'playing' }, { headers: dHeaders })
  assert.equal(r.status, 401)

  // Cart overflow check: second organisation cannot read first org's data
  const other = makeClient()
  r = await other.req('POST', '/api/v1/auth/signup', { name: 'Other Owner', email: 'other@example.test', password: 'password123', orgName: 'Other Cafe' })
  assert.equal(r.status, 200)
  other.setCsrf(r.body.csrfToken)
  r = await other.req('GET', `/api/v1/screens/${screenId}`)
  assert.equal(r.status, 404)
  r = await other.req('GET', `/api/v1/assets/${assetId}/file`)
  assert.equal(r.status, 404)
  r = await other.req('GET', `/api/v1/playlists/${playlistId}`)
  assert.equal(r.status, 404)

  void managerOrgId
})
