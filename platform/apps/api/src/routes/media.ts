import type { FastifyInstance } from 'fastify'
import { createReadStream, existsSync, statSync, unlinkSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { all, get, run, tx, parseJson } from '../db.ts'
import { HttpError, uuid, nowIso, sha256hex, requireString, optionalString } from '../util.ts'
import { requireAuth, requirePermission, requireOrg, audit, scopedLocationIds } from '../auth.ts'
import { STORAGE_DIR } from '../db.ts'
import { validateScene, type Scene } from '../../../../packages/shared/src/index.ts'
import { TEMPLATES, MENU_LAYOUTS } from '../templates.ts'

const MAX_UPLOAD_BYTES = 300 * 1024 * 1024

function detectKind(buf: Buffer): { kind: 'image' | 'video' | 'audio'; mime: string; ext: string } | null {
  if (buf.length < 12) return null
  const hex = buf.subarray(0, 12).toString('hex')
  if (hex.startsWith('ffd8ff')) return { kind: 'image', mime: 'image/jpeg', ext: 'jpg' }
  if (hex.startsWith('89504e47')) return { kind: 'image', mime: 'image/png', ext: 'png' }
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return { kind: 'image', mime: 'image/webp', ext: 'webp' }
  if (buf.subarray(0, 6).toString() === 'GIF87a' || buf.subarray(0, 6).toString() === 'GIF89a') return { kind: 'image', mime: 'image/gif', ext: 'gif' }
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WAVE') return { kind: 'audio', mime: 'audio/wav', ext: 'wav' }
  if (buf.subarray(4, 8).toString() === 'ftyp') {
    const brand = buf.subarray(8, 12).toString()
    if (brand.startsWith('M4A')) return { kind: 'audio', mime: 'audio/mp4', ext: 'm4a' }
    return { kind: 'video', mime: 'video/mp4', ext: 'mp4' }
  }
  if (hex.startsWith('1a45dfa3')) return { kind: 'video', mime: 'video/webm', ext: 'webm' }
  if (buf.subarray(0, 3).toString() === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return { kind: 'audio', mime: 'audio/mpeg', ext: 'mp3' }
  return null
}

export function assetUsage(orgId: string, assetId: string) {
  const where: string[] = []
  const draftPl = all("SELECT pv.id, p.name, pv.state, pv.entries_json FROM playlist_versions pv JOIN playlists p ON p.id = pv.playlist_id WHERE pv.org_id = ? AND p.archived_at IS NULL", orgId)
  for (const v of draftPl) {
    const entries = parseJson<any[]>(v.entries_json, [])
    const usedDirect = entries.some((e) => (e.type === 'image' || e.type === 'video') && e.assetId === assetId)
    let usedDesign = false
    for (const e of entries) {
      if (e.type !== 'design') continue
      const dv = get('SELECT scene_json FROM design_versions WHERE id = ? AND org_id = ?', e.designVersionId, orgId)
      const scene = parseJson<Scene | null>(dv?.scene_json, null)
      if (scene?.layers?.some((l) => l.type === 'image' && l.assetId === assetId)) usedDesign = true
    }
    if (usedDirect || usedDesign) where.push(`Playlist “${v.name}” (${v.state} v)`)
  }
  const designs = all("SELECT d.name, d.draft_version_id, dv.scene_json FROM designs d JOIN design_versions dv ON dv.id = d.draft_version_id WHERE d.org_id = ? AND d.status = 'active' AND d.draft_version_id IS NOT NULL", orgId)
  for (const d of designs) {
    const scene = parseJson<Scene | null>(d.scene_json, null)
    if (scene?.layers?.some((l) => l.type === 'image' && l.assetId === assetId)) where.push(`Design “${d.name}”`)
  }
  const items = all('SELECT name FROM menu_items WHERE org_id = ? AND image_asset_id = ?', orgId, assetId)
  for (const it of items) where.push(`Menu item “${it.name}”`)
  return [...new Set(where)]
}

export async function mediaRoutes(app: FastifyInstance) {
  // ----- Media library -----
  app.get('/api/v1/assets', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'media.read')
    const q = req.query as any
    const rows = all("SELECT * FROM assets WHERE org_id = ? AND archived_at IS NULL ORDER BY created_at DESC LIMIT 500", o.orgId)
    const search = String(q.search || '').toLowerCase()
    const kind = String(q.kind || '')
    const settings = JSON.parse(get('SELECT settings_json FROM organisations WHERE id = ?', o.orgId)?.settings_json || '{}')
    const quota = settings.mediaQuotaBytes || 5 * 1024 * 1024 * 1024
    const usedBytes = rows.reduce((s: number, a: any) => s + a.size_bytes, 0)
    const assets = rows
      .filter((a: any) => (!kind || a.kind === kind) && (!search || a.name.toLowerCase().includes(search) || (a.filename || '').toLowerCase().includes(search)))
      .map((a: any) => ({
        id: a.id, name: a.name, kind: a.kind, mime: a.mime, filename: a.filename, sizeBytes: a.size_bytes,
        width: a.width, height: a.height, durationMs: a.duration_ms, status: a.status, sha256: a.sha256,
        tags: parseJson<string[]>(a.tags_json, []), createdAt: a.created_at, updatedAt: a.updated_at,
        previewUrl: `/api/v1/assets/${a.id}/file`, usage: assetUsage(o.orgId, a.id).length,
      }))
    return { assets, storage: { usedBytes, quotaBytes: quota } }
  })

  app.post('/api/v1/assets', async (req, reply) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'media.upload')
    const data = await (req as any).file()
    if (!data) throw new HttpError(422, 'NO_FILE', 'Choose a file to upload.')
    const fields = data.fields || {}
    let buf: Buffer
    try { buf = await data.toBuffer() } catch (err: any) {
      throw new HttpError(413, 'FILE_TOO_LARGE', 'File is too large. The limit is 300 MB per file.')
    }
    if (buf.length === 0) throw new HttpError(422, 'EMPTY_FILE', 'The file is empty.')
    if (buf.length > MAX_UPLOAD_BYTES) throw new HttpError(413, 'FILE_TOO_LARGE', 'File is too large. The limit is 300 MB per file.')
    const detected = detectKind(buf)
    if (!detected) throw new HttpError(415, 'UNSUPPORTED_FILE', 'Unsupported file. Upload JPEG, PNG, WebP, GIF, MP4, WebM, MP3, WAV or M4A.')
    const orgRow = get('SELECT settings_json FROM organisations WHERE id = ?', o.orgId)
    const settings = JSON.parse(orgRow?.settings_json || '{}')
    const quota = settings.mediaQuotaBytes || 5 * 1024 * 1024 * 1024
    const used = get('SELECT COALESCE(SUM(size_bytes), 0) AS s FROM assets WHERE org_id = ? AND archived_at IS NULL', o.orgId)?.s || 0
    if (used + buf.length > quota) throw new HttpError(413, 'QUOTA_EXCEEDED', 'Storage quota exceeded. Archive unused media or raise the quota in Settings.')
    const id = uuid()
    const ext = detected.ext
    const key = `${o.orgId}/${id}.${ext}`
    const path = join(STORAGE_DIR, 'objects', key)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, buf)
    const filename = String((fields.filename?.value || data.filename || `upload.${ext}`)).slice(0, 200)
    const display = optionalString(fields.name?.value, 160) || filename.replace(/\.[^.]+$/, '')
    const width = Number(fields.width?.value) || null
    const height = Number(fields.height?.value) || null
    const durationMs = Number(fields.durationMs?.value) || null
    const now = nowIso()
    run(`INSERT INTO assets (id, org_id, name, kind, filename, mime, size_bytes, width, height, duration_ms, sha256, storage_key, status, tags_json, uploaded_by, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, o.orgId, display, detected.kind, filename, detected.mime, buf.length, width, height, durationMs, sha256hex(buf), key, 'ready', '[]', ctx.userId, now, now)
    audit(o.orgId, 'user', ctx.userId, 'media.uploaded', 'asset', id, `Uploaded ${detected.kind} “${display}” (${buf.length} bytes).`)
    return reply.code(201).send({ id, name: display, kind: detected.kind, mime: detected.mime, sizeBytes: buf.length, width, height, durationMs, status: 'ready' })
  })

  app.get('/api/v1/assets/:id/file', async (req, reply) => {
    const ctx = requireAuth(req)
    const o = requireOrg(ctx)
    const asset = get('SELECT * FROM assets WHERE id = ? AND org_id = ?', (req.params as any).id, o.orgId)
    if (!asset) throw new HttpError(404, 'NOT_FOUND', 'Asset not found.')
    const path = join(STORAGE_DIR, 'objects', asset.storage_key || '')
    if (!existsSync(path)) throw new HttpError(404, 'FILE_MISSING', 'Stored file is missing.')
    const size = statSync(path).size
    const range = req.headers.range
    reply.header('Content-Type', asset.mime || 'application/octet-stream')
    reply.header('Accept-Ranges', 'bytes')
    reply.header('Cache-Control', 'private, max-age=300')
    reply.header('X-Content-Type-Options', 'nosniff')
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
  })

  app.patch('/api/v1/assets/:id', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'media.manage')
    const asset = get('SELECT * FROM assets WHERE id = ? AND org_id = ?', (req.params as any).id, o.orgId)
    if (!asset) throw new HttpError(404, 'NOT_FOUND', 'Asset not found.')
    const b = req.body as any
    const name = b.name !== undefined ? requireString(b.name, 'Name', 160) : asset.name
    const tags = Array.isArray(b.tags) ? b.tags.map((t: any) => String(t).slice(0, 40)).slice(0, 20) : parseJson<string[]>(asset.tags_json, [])
    run('UPDATE assets SET name = ?, tags_json = ?, updated_at = ? WHERE id = ?', name, JSON.stringify(tags), nowIso(), asset.id)
    audit(o.orgId, 'user', ctx.userId, 'media.updated', 'asset', asset.id, `Media “${name}” updated.`)
    return { ok: true }
  })

  app.get('/api/v1/assets/:id/references', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'media.read')
    const asset = get('SELECT id FROM assets WHERE id = ? AND org_id = ?', (req.params as any).id, o.orgId)
    if (!asset) throw new HttpError(404, 'NOT_FOUND', 'Asset not found.')
    return { references: assetUsage(o.orgId, asset.id) }
  })

  app.post('/api/v1/assets/:id/archive', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'media.manage')
    const asset = get('SELECT * FROM assets WHERE id = ? AND org_id = ?', (req.params as any).id, o.orgId)
    if (!asset) throw new HttpError(404, 'NOT_FOUND', 'Asset not found.')
    const refs = assetUsage(o.orgId, asset.id)
    if (refs.length > 0) throw new HttpError(409, 'IN_USE', `This media is still used by: ${refs.join(', ')}. Remove those references first.`, { references: refs })
    run('UPDATE assets SET archived_at = ?, updated_at = ? WHERE id = ?', nowIso(), nowIso(), asset.id)
    audit(o.orgId, 'user', ctx.userId, 'media.archived', 'asset', asset.id, `Media “${asset.name}” archived.`)
    return { ok: true }
  })

  app.post('/api/v1/assets/:id/restore', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'media.manage')
    const asset = get('SELECT * FROM assets WHERE id = ? AND org_id = ?', (req.params as any).id, o.orgId)
    if (!asset) throw new HttpError(404, 'NOT_FOUND', 'Asset not found.')
    run('UPDATE assets SET archived_at = NULL, updated_at = ? WHERE id = ?', nowIso(), asset.id)
    audit(o.orgId, 'user', ctx.userId, 'media.restored', 'asset', asset.id, `Media “${asset.name}” restored.`)
    return { ok: true }
  })

  app.delete('/api/v1/assets/:id', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'media.manage')
    const asset = get('SELECT * FROM assets WHERE id = ? AND org_id = ?', (req.params as any).id, o.orgId)
    if (!asset) throw new HttpError(404, 'NOT_FOUND', 'Asset not found.')
    if (!asset.archived_at) throw new HttpError(409, 'ARCHIVE_FIRST', 'Archive the media first. Only archived, unreferenced media can be permanently deleted.')
    const refs = assetUsage(o.orgId, asset.id)
    if (refs.length > 0) throw new HttpError(409, 'IN_USE', `This media is still referenced by: ${refs.join(', ')}.`)
    const path = join(STORAGE_DIR, 'objects', asset.storage_key || '')
    if (existsSync(path)) unlinkSync(path)
    run('DELETE FROM assets WHERE id = ?', asset.id)
    audit(o.orgId, 'user', ctx.userId, 'media.deleted', 'asset', asset.id, `Media “${asset.name}” deleted permanently.`)
    return { ok: true }
  })

  // ----- Templates -----
  app.get('/api/v1/templates', async (req) => {
    requireAuth(req)
    return {
      templates: TEMPLATES.map((t) => ({ id: t.id, title: t.title, category: t.category, orientation: t.orientation, description: t.description, preview: t.build({}) })),
      menuLayouts: Object.entries(MENU_LAYOUTS).map(([id, v]) => ({ id, ...v })),
    }
  })

  // ----- Designs -----
  app.get('/api/v1/designs', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'designs.read')
    const rows = all("SELECT d.*, u.name AS author FROM designs d LEFT JOIN users u ON u.id = d.created_by WHERE d.org_id = ? AND d.status = 'active' ORDER BY d.updated_at DESC", o.orgId)
    const designs = rows.map((d: any) => {
      const draft = d.draft_version_id ? get('SELECT * FROM design_versions WHERE id = ?', d.draft_version_id) : null
      const approved = d.latest_approved_version_id ? get('SELECT * FROM design_versions WHERE id = ?', d.latest_approved_version_id) : null
      return {
        id: d.id, name: d.name, orientation: d.orientation, author: d.author || '—', createdAt: d.created_at, updatedAt: d.updated_at,
        draftVersionId: d.draft_version_id, draftVersionNo: draft?.version_no || null, draftScene: draft ? parseJson<Scene | null>(draft.scene_json, null) : null,
        approvedVersionId: d.latest_approved_version_id, approvedVersionNo: approved?.version_no || null,
        status: draft && approved && draft.id === approved.id ? 'approved' : approved ? 'draft_changes' : 'draft',
      }
    })
    return { designs }
  })

  app.post('/api/v1/designs', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'designs.edit')
    const b = req.body as any
    const name = requireString(b?.name, 'Design name', 160)
    const orientation = b?.orientation === 'portrait' ? 'portrait' : 'landscape'
    let scene: Scene | null = null
    if (b?.templateId) {
      const tpl = TEMPLATES.find((t) => t.id === b.templateId)
      if (!tpl) throw new HttpError(404, 'TEMPLATE_NOT_FOUND', 'Template not found.')
      if (tpl.orientation !== orientation) throw new HttpError(422, 'ORIENTATION_MISMATCH', 'Template orientation does not match the chosen canvas.')
      scene = tpl.build({ menuVersionId: b.menuVersionId || '' })
    }
    if (!scene) {
      const dims = orientation === 'portrait' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 }
      scene = { schema: 'vf-scene/1', width: dims.width, height: dims.height, background: { type: 'gradient', color: '#0b1220', color2: '#182a4d' }, layers: [] }
    }
    const id = uuid(); const verId = uuid(); const now = nowIso()
    tx(() => {
      run("INSERT INTO designs (id, org_id, name, orientation, draft_version_id, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)", id, o.orgId, name, orientation, verId, ctx.userId, now, now)
      run("INSERT INTO design_versions (id, org_id, design_id, version_no, scene_json, state, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)", verId, o.orgId, id, 1, JSON.stringify(scene), 'draft', ctx.userId, now)
    })
    audit(o.orgId, 'user', ctx.userId, 'design.created', 'design', id, `Design “${name}” created.`)
    return { id, versionId: verId }
  })

  app.get('/api/v1/designs/:id', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'designs.read')
    const d = get('SELECT * FROM designs WHERE id = ? AND org_id = ?', (req.params as any).id, o.orgId)
    if (!d) throw new HttpError(404, 'NOT_FOUND', 'Design not found.')
    const versions = all('SELECT id, version_no, state, created_by, created_at, approved_by, approved_at FROM design_versions WHERE design_id = ? ORDER BY version_no DESC', d.id)
    const draft = d.draft_version_id ? get('SELECT * FROM design_versions WHERE id = ?', d.draft_version_id) : null
    return {
      id: d.id, name: d.name, orientation: d.orientation, updatedAt: d.updated_at,
      draftVersionId: d.draft_version_id, latestApprovedVersionId: d.latest_approved_version_id,
      draftScene: draft ? parseJson<Scene>(draft.scene_json, null as any) : null,
      draftState: draft?.state, draftVersionNo: draft?.version_no, versions,
    }
  })

  app.put('/api/v1/designs/:id/draft', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'designs.edit')
    const d = get("SELECT * FROM designs WHERE id = ? AND org_id = ? AND status = 'active'", (req.params as any).id, o.orgId)
    if (!d) throw new HttpError(404, 'NOT_FOUND', 'Design not found.')
    const b = req.body as any
    if (b.name !== undefined) {
      const name = requireString(b.name, 'Design name', 160)
      run('UPDATE designs SET name = ? WHERE id = ?', name, d.id)
    }
    const scene = b.scene as Scene
    if (!scene || typeof scene !== 'object' || !Array.isArray(scene.layers)) throw new HttpError(422, 'VALIDATION_ERROR', 'Scene data is required.')
    const warnings = validateScene(scene, d.orientation)
    for (const layer of scene.layers) {
      if (layer.type === 'image' && layer.assetId) {
        if (!get('SELECT id FROM assets WHERE id = ? AND org_id = ? AND archived_at IS NULL', layer.assetId, o.orgId)) warnings.push(`Image layer "${layer.name || layer.id}" uses missing media.`)
      }
      if (layer.type === 'text' && layer.binding?.menuVersionId) {
        if (!get('SELECT id FROM menu_versions WHERE id = ? AND org_id = ?', layer.binding.menuVersionId, o.orgId)) warnings.push(`Bound text layer "${layer.name || layer.id}" links to a missing menu.`)
      }
      if (layer.type === 'menu' && layer.menuVersionId) {
        if (!get('SELECT id FROM menu_versions WHERE id = ? AND org_id = ?', layer.menuVersionId, o.orgId)) warnings.push(`Menu block "${layer.name || layer.id}" links to a missing menu.`)
      }
    }
    const now = nowIso()
    let versionId = d.draft_version_id
    tx(() => {
      const cur = versionId ? get('SELECT * FROM design_versions WHERE id = ?', versionId) : null
      if (cur && cur.state === 'draft') {
        run('UPDATE design_versions SET scene_json = ? WHERE id = ?', JSON.stringify(scene), cur.id)
      } else {
        const max = get('SELECT COALESCE(MAX(version_no), 0) AS m FROM design_versions WHERE design_id = ?', d.id)?.m || 0
        versionId = uuid()
        run("INSERT INTO design_versions (id, org_id, design_id, version_no, scene_json, state, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)", versionId, o.orgId, d.id, max + 1, JSON.stringify(scene), 'draft', ctx.userId, now)
        run('UPDATE designs SET draft_version_id = ? WHERE id = ?', versionId, d.id)
      }
      run('UPDATE designs SET updated_at = ? WHERE id = ?', now, d.id)
    })
    return { ok: true, draftVersionId: versionId, warnings, updatedAt: now }
  })

  app.post('/api/v1/designs/:id/duplicate', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'designs.edit')
    const d = get('SELECT * FROM designs WHERE id = ? AND org_id = ?', (req.params as any).id, o.orgId)
    if (!d) throw new HttpError(404, 'NOT_FOUND', 'Design not found.')
    const src = d.draft_version_id ? get('SELECT * FROM design_versions WHERE id = ?', d.draft_version_id) : null
    if (!src) throw new HttpError(409, 'NO_SCENE', 'Design has no saved scene.')
    const id = uuid(); const verId = uuid(); const now = nowIso()
    const name = `${d.name} (copy)`.slice(0, 160)
    tx(() => {
      run('INSERT INTO designs (id, org_id, name, orientation, draft_version_id, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', id, o.orgId, name, d.orientation, verId, ctx.userId, now, now)
      run("INSERT INTO design_versions (id, org_id, design_id, version_no, scene_json, state, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)", verId, o.orgId, id, 1, src.scene_json, 'draft', ctx.userId, now)
    })
    return { id }
  })

  app.post('/api/v1/designs/:id/archive', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'designs.edit')
    const d = get("SELECT * FROM designs WHERE id = ? AND org_id = ? AND status = 'active'", (req.params as any).id, o.orgId)
    if (!d) throw new HttpError(404, 'NOT_FOUND', 'Design not found.')
    const versionIds = all('SELECT id FROM design_versions WHERE design_id = ?', d.id).map((v: any) => v.id)
    const refs: string[] = []
    for (const v of all("SELECT pv.entries_json, p.name FROM playlist_versions pv JOIN playlists p ON p.id = pv.playlist_id WHERE pv.org_id = ? AND p.archived_at IS NULL", o.orgId)) {
      const entries = parseJson<any[]>(v.entries_json, [])
      if (entries.some((e) => e.type === 'design' && versionIds.includes(e.designVersionId))) refs.push(`Playlist “${v.name}”`)
    }
    if (refs.length > 0) throw new HttpError(409, 'IN_USE', `This design is used by: ${[...new Set(refs)].join(', ')}. Remove it from those playlists first.`)
    run("UPDATE designs SET status = 'archived', updated_at = ? WHERE id = ?", nowIso(), d.id)
    audit(o.orgId, 'user', ctx.userId, 'design.archived', 'design', d.id, `Design “${d.name}” archived.`)
    return { ok: true }
  })
}
