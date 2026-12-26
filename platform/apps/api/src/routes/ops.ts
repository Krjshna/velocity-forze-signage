import type { FastifyInstance } from 'fastify'
import { all, get, run, parseJson, db } from '../db.ts'
import { HttpError, nowIso, csvEscape, uuid } from '../util.ts'
import { requireAuth, requirePermission, requireOrg, inLocationScope, orgSettings, audit } from '../auth.ts'
import { screenStatus, previewForManifest } from '../release.ts'
import type { Manifest } from '../../../../packages/shared/src/index.ts'

function csv(rows: any[][]) {
  return '\ufeff' + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n')
}

export default async function opsRoutes(app: FastifyInstance) {
  function scopedScreens(ctx: any) {
    const o = requireOrg(ctx)
    return all("SELECT * FROM screens WHERE org_id = ? AND status = 'active' ORDER BY created_at", o.orgId).filter((s: any) => inLocationScope(o, s.location_id))
  }

  app.get('/api/v1/overview', async (req) => {
    const ctx = requireAuth(req)
    const o = requireOrg(ctx)
    const settings = orgSettings(o.orgId)
    const locRows = all("SELECT * FROM locations WHERE org_id = ? AND status = 'active'", o.orgId).filter((l: any) => inLocationScope(o, l.id))
    const screens = scopedScreens(ctx)
    const screenIds = new Set(screens.map((s: any) => s.id))
    const st = screens.map((s: any) => screenStatus(s, settings))
    const counts = {
      total: screens.length,
      online: st.filter((x) => x.connection === 'online').length,
      offline: st.filter((x) => x.connection === 'offline').length,
      neverConnected: st.filter((x) => x.connection === 'never_connected').length,
      upToDate: st.filter((x) => x.delivery === 'applied').length,
      updating: st.filter((x) => x.delivery === 'syncing' || x.delivery === 'update_pending').length,
      attention: st.filter((x) => x.needsAttention).length,
      noContent: st.filter((x) => x.delivery === 'no_content').length,
    }
    const canApprove = ctx.permissions.includes('content.approve')
    const pendingRows = all("SELECT * FROM approval_requests WHERE org_id = ? AND status = 'pending' ORDER BY created_at DESC", o.orgId).filter((a: any) => canApprove || a.requester_id === ctx.userId)
    const alerts = all("SELECT a.*, s.name AS screen_name FROM alerts a LEFT JOIN screens s ON s.id = a.screen_id WHERE a.org_id = ? AND a.state != 'resolved' ORDER BY a.last_at DESC", o.orgId).filter((a: any) => !a.screen_id || screenIds.has(a.screen_id))
    const storageUsed = get('SELECT COALESCE(SUM(size_bytes), 0) AS s FROM assets WHERE org_id = ? AND archived_at IS NULL', o.orgId)?.s || 0
    const releasesCount = get('SELECT COUNT(*) AS c FROM releases WHERE org_id = ?', o.orgId)?.c || 0
    const lastRelease = all('SELECT r.*, u.name AS actor_name FROM releases r LEFT JOIN users u ON u.id = r.actor_id WHERE r.org_id = ? ORDER BY r.version_no DESC LIMIT 1', o.orgId)[0] || null
    const lastReleaseTargets = lastRelease ? all('SELECT t.* FROM release_targets t WHERE t.release_id = ?', lastRelease.id).filter((t: any) => screenIds.has(t.screen_id)) : []
    const locations = locRows.map((l: any) => {
      const ls = screens.filter((s: any) => s.location_id === l.id)
      const lss = ls.map((s: any) => screenStatus(s, settings))
      return {
        id: l.id, name: l.name, screenCount: ls.length,
        online: lss.filter((x) => x.connection === 'online').length,
        offline: lss.filter((x) => x.connection === 'offline').length,
        attention: lss.filter((x) => x.needsAttention).length,
        upToDate: lss.filter((x) => x.delivery === 'applied').length,
      }
    })
    const anyPlaylist = get('SELECT id FROM playlists WHERE org_id = ? AND archived_at IS NULL', o.orgId)
    const setup = {
      hasLocation: locRows.length > 0,
      hasScreen: screens.length > 0,
      hasMedia: (get('SELECT COUNT(*) AS c FROM assets WHERE org_id = ? AND archived_at IS NULL', o.orgId)?.c || 0) > 0,
      hasPlaylist: !!anyPlaylist,
      hasPublished: releasesCount > 0,
      hasApplied: screens.some((s: any) => s.applied_generation > 0 && s.applied_generation >= s.desired_generation),
    }
    const recentActivity = all("SELECT a.id, a.action, a.summary, a.created_at, u.name AS actor_name FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id WHERE a.org_id = ? ORDER BY a.created_at DESC LIMIT 10", o.orgId)
      .map((a: any) => ({ id: a.id, action: a.action, summary: a.summary, createdAt: a.created_at, actor: a.actor_name || 'System' }))
    const playback7 = get("SELECT COUNT(*) AS c FROM playback_events pe JOIN screens s ON s.id = pe.screen_id WHERE pe.org_id = ? AND pe.event_type = 'started' AND pe.received_at >= ?", o.orgId, new Date(Date.now() - 7 * 86400000).toISOString())?.c || 0
    return {
      counts, locations, alerts: alerts.slice(0, 8), pendingApprovals: pendingRows.length, pendingApprovalsList: pendingRows.slice(0, 5).map((a: any) => ({ id: a.id, title: a.title, type: a.type, createdAt: a.created_at })),
      storage: { usedBytes: storageUsed, quotaBytes: settings.mediaQuotaBytes || 5 * 1024 * 1024 * 1024 },
      releases: {
        total: releasesCount,
        last: lastRelease ? {
          id: lastRelease.id, versionNo: lastRelease.version_no, source: lastRelease.source, createdAt: lastRelease.created_at, actor: lastRelease.actor_name || 'System',
          targets: lastReleaseTargets.length, applied: lastReleaseTargets.filter((t: any) => t.status === 'applied').length,
        } : null,
      },
      setup, recentActivity, playbackStarts7d: playback7,
      screensPreview: screens.slice(0, 6).map((s: any) => {
        const status = screenStatus(s, settings)
        const loc = locRows.find((l: any) => l.id === s.location_id)
        return { id: s.id, name: s.name, locationName: loc?.name || '—', status, currentItem: s.current_item_json ? parseJson(s.current_item_json, null) : null }
      }),
      offlineThresholdSeconds: settings.offlineThresholdSeconds,
      generatedAt: nowIso(),
    }
  })

  app.get('/api/v1/reports/device-health', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'reports.read')
    const settings = orgSettings(o.orgId)
    const locs = new Map(all('SELECT id, name FROM locations WHERE org_id = ?', o.orgId).map((l: any) => [l.id, l.name]))
    const rows = scopedScreens(ctx).map((s: any) => {
      const st = screenStatus(s, settings)
      const appliedRelease = s.applied_release_id ? get('SELECT version_no FROM releases WHERE id = ?', s.applied_release_id) : null
      return {
        screenId: s.id, screen: s.name, location: locs.get(s.location_id) || '—', platform: s.platform, appVersion: s.app_version || '',
        connection: st.connection, delivery: st.delivery, label: st.label, desiredGeneration: s.desired_generation, appliedGeneration: s.applied_generation,
        appliedRelease: appliedRelease ? `v${appliedRelease.version_no}` : '', lastSeenAt: s.last_seen_at || '', currentItem: s.current_item_json ? parseJson(s.current_item_json, null)?.label || '' : '',
        lastError: parseJson(s.sync_json, {}).lastError || '', cacheBytes: s.cache_bytes ?? '',
      }
    })
    return { rows, generatedAt: nowIso() }
  })

  app.get('/api/v1/reports/delivery', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'reports.read')
    const releaseIds = all('SELECT id FROM releases WHERE org_id = ?', o.orgId).map((r: any) => r.id)
    const allowed = new Set(scopedScreens(ctx).map((s: any) => s.id))
    const rows: any[] = []
    for (const rel of all('SELECT r.*, u.name AS actor_name FROM releases r LEFT JOIN users u ON u.id = r.actor_id WHERE r.org_id = ? ORDER BY r.version_no DESC LIMIT 50', o.orgId)) {
      const ts = all('SELECT t.*, s.name AS screen_name FROM release_targets t LEFT JOIN screens s ON s.id = t.screen_id WHERE t.release_id = ?', rel.id).filter((t: any) => allowed.has(t.screen_id))
      for (const t of ts) {
        const latencySec = t.applied_at ? Math.max(0, Math.round((Date.parse(t.applied_at) - Date.parse(rel.created_at)) / 1000)) : ''
        rows.push({
          releaseId: rel.id, version: `v${rel.version_no}`, source: rel.source, actor: rel.actor_name || 'System', createdAt: rel.created_at,
          screenId: t.screen_id, screen: t.screen_name || 'Removed screen', generation: t.generation, status: t.status, error: t.error || '',
          deliveredAt: t.delivered_at || '', verifiedAt: t.verified_at || '', appliedAt: t.applied_at || '', applyLatencySeconds: latencySec,
        })
      }
    }
    void releaseIds
    return { rows, generatedAt: nowIso() }
  })

  app.get('/api/v1/reports/playback', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'reports.read')
    const days = Math.min(30, Math.max(1, Number((req.query as any).days) || 7))
    const since = new Date(Date.now() - days * 86400000).toISOString()
    const allowed = new Set(scopedScreens(ctx).map((s: any) => s.id))
    const raw = all("SELECT p.*, s.name AS screen_name FROM playback_events p LEFT JOIN screens s ON s.id = p.screen_id WHERE p.org_id = ? AND p.received_at >= ? ORDER BY p.received_at DESC LIMIT 1000", o.orgId, since)
      .filter((p: any) => allowed.has(p.screen_id))
    const byScreen = new Map<string, { screen: string; started: number; ended: number; lastAt: string }>()
    for (const p of raw) {
      const cur = byScreen.get(p.screen_id) || { screen: p.screen_name || 'Screen', started: 0, ended: 0, lastAt: p.received_at }
      if (p.event_type === 'started') cur.started++
      if (p.event_type === 'ended') cur.ended++
      if (p.received_at > cur.lastAt) cur.lastAt = p.received_at
      byScreen.set(p.screen_id, cur)
    }
    return {
      days, summary: [...byScreen.entries()].map(([screenId, v]) => ({ screenId, ...v })),
      events: raw.slice(0, 200).map((p: any) => ({ id: p.id, screen: p.screen_name || 'Screen', itemType: p.item_type, itemLabel: p.item_label, eventType: p.event_type, startedAt: p.started_at, endedAt: p.ended_at, receivedAt: p.received_at })),
      generatedAt: nowIso(),
    }
  })

  app.get('/api/v1/reports/storage', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'reports.read')
    const settings = orgSettings(o.orgId)
    const assets = all('SELECT * FROM assets WHERE org_id = ? AND archived_at IS NULL', o.orgId)
    const byKind: Record<string, { count: number; bytes: number }> = {}
    for (const a of assets) {
      byKind[a.kind] = byKind[a.kind] || { count: 0, bytes: 0 }
      byKind[a.kind].count++; byKind[a.kind].bytes += a.size_bytes || 0
    }
    const archived = get('SELECT COUNT(*) AS c, COALESCE(SUM(size_bytes),0) AS b FROM assets WHERE org_id = ? AND archived_at IS NOT NULL', o.orgId)
    return {
      usedBytes: assets.reduce((s: number, a: any) => s + (a.size_bytes || 0), 0),
      quotaBytes: settings.mediaQuotaBytes || 5 * 1024 * 1024 * 1024,
      byKind, archivedCount: archived?.c || 0, archivedBytes: archived?.b || 0,
      largest: assets.sort((a: any, b: any) => b.size_bytes - a.size_bytes).slice(0, 10).map((a: any) => ({ id: a.id, name: a.name, kind: a.kind, sizeBytes: a.size_bytes, createdAt: a.created_at })),
      generatedAt: nowIso(),
    }
  })

  app.get('/api/v1/audit', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'audit.read')
    const q = req.query as any
    const rows = all("SELECT a.*, u.name AS actor_name FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id WHERE a.org_id = ? ORDER BY a.created_at DESC LIMIT 300", o.orgId)
      .filter((a: any) => !q.action || a.action.startsWith(String(q.action)) || a.resource_type === String(q.action))
      .slice(0, 200)
    return { events: rows.map((a: any) => ({ id: a.id, actorType: a.actor_type, actor: a.actor_name || (a.actor_type === 'system' ? 'System' : a.actor_type === 'device' ? 'Device' : '—'), action: a.action, resourceType: a.resource_type, resourceId: a.resource_id, summary: a.summary, meta: parseJson(a.meta_json, {}), createdAt: a.created_at })) }
  })

  app.get('/api/v1/reports/export', async (req, reply) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'reports.read')
    const type = String((req.query as any).type || '')
    const settings = orgSettings(o.orgId)
    const locs = new Map(all('SELECT id, name FROM locations WHERE org_id = ?', o.orgId).map((l: any) => [l.id, l.name]))
    const screens = scopedScreens(ctx)
    const allowed = new Set(screens.map((s: any) => s.id))
    let rows: any[][] = []
    let name = 'export'
    if (type === 'device-health') {
      const data = screens.map((s: any) => {
        const st = screenStatus(s, settings)
        const ar = s.applied_release_id ? get('SELECT version_no FROM releases WHERE id = ?', s.applied_release_id) : null
        return [s.name, locs.get(s.location_id) || '', s.platform, s.app_version || '', st.connection, st.delivery, s.desired_generation, s.applied_generation, ar ? 'v' + ar.version_no : '', s.last_seen_at || '', s.current_item_json ? parseJson(s.current_item_json, null)?.label || '' : '', parseJson(s.sync_json, {}).lastError || '', s.cache_bytes ?? '']
      })
      rows = [['Screen', 'Outlet', 'Platform', 'App version', 'Connection', 'Delivery', 'Desired gen', 'Applied gen', 'Applied release', 'Last seen', 'Current item', 'Last error', 'Cache bytes'], ...data]
      name = 'device-health'
    } else if (type === 'delivery') {
      const data: any[] = []
      for (const rel of all('SELECT r.*, u.name AS actor_name FROM releases r LEFT JOIN users u ON u.id = r.actor_id WHERE r.org_id = ? ORDER BY r.version_no DESC LIMIT 100', o.orgId)) {
        for (const t of all('SELECT t.*, s.name AS screen_name FROM release_targets t LEFT JOIN screens s ON s.id = t.screen_id WHERE t.release_id = ?', rel.id)) {
          if (!allowed.has(t.screen_id)) continue
          const lat = t.applied_at ? Math.max(0, Math.round((Date.parse(t.applied_at) - Date.parse(rel.created_at)) / 1000)) : ''
          data.push(['v' + rel.version_no, rel.source, rel.actor_name || 'System', rel.created_at, t.screen_name || '', t.generation, t.status, t.error || '', t.delivered_at || '', t.verified_at || '', t.applied_at || '', lat])
        }
      }
      rows = [['Version', 'Source', 'Actor', 'Created', 'Screen', 'Generation', 'Status', 'Error', 'Delivered', 'Verified', 'Applied', 'Latency seconds'], ...data]
      name = 'release-delivery'
    } else if (type === 'playback') {
      const since = new Date(Date.now() - 7 * 86400000).toISOString()
      const data = all('SELECT p.*, s.name AS screen_name FROM playback_events p LEFT JOIN screens s ON s.id = p.screen_id WHERE p.org_id = ? AND p.received_at >= ? ORDER BY p.received_at DESC LIMIT 2000', o.orgId, since).filter((p: any) => allowed.has(p.screen_id))
      rows = [['Screen', 'Item type', 'Item', 'Event', 'Started', 'Ended', 'Received'], ...data.map((d: any) => [d.screen_name || '', d.item_type, d.item_label, d.event_type, d.started_at || '', d.ended_at || '', d.received_at])]
      name = 'playback-last-7-days'
    } else if (type === 'audit') {
      const data = all("SELECT a.*, u.name AS actor_name FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id WHERE a.org_id = ? ORDER BY a.created_at DESC LIMIT 5000", o.orgId)
      rows = [['Time', 'Actor', 'Action', 'Resource', 'Summary'], ...data.map((d: any) => [d.created_at, d.actor_name || d.actor_type, d.action, `${d.resource_type || ''}:${d.resource_id || ''}`, d.summary])]
      name = 'audit-log'
    } else {
      throw new HttpError(422, 'VALIDATION_ERROR', 'Unknown export type.')
    }
    reply.header('Content-Type', 'text/csv; charset=utf-8')
    reply.header('Content-Disposition', `attachment; filename="vf-${name}-${new Date().toISOString().slice(0, 10)}.csv"`)
    return reply.send(csv(rows))
  })

  app.get('/api/v1/alerts', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'reports.read')
    const allowed = new Set(scopedScreens(ctx).map((s: any) => s.id))
    const alerts = all("SELECT a.*, s.name AS screen_name, s.location_id FROM alerts a LEFT JOIN screens s ON s.id = a.screen_id WHERE a.org_id = ? ORDER BY a.last_at DESC LIMIT 200", o.orgId)
      .filter((a: any) => !a.screen_id || allowed.has(a.screen_id))
      .filter((a: any) => !(req.query as any).state || (req.query as any).state === 'all' || a.state === (req.query as any).state)
    return { alerts: alerts.map((a: any) => ({ id: a.id, screenId: a.screen_id, screenName: a.screen_name || '—', type: a.type, severity: a.severity, state: a.state, message: a.message, firstAt: a.first_at, lastAt: a.last_at })) }
  })

  app.post('/api/v1/alerts/:id/ack', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'reports.read')
    const a = get("SELECT * FROM alerts WHERE id = ? AND org_id = ? AND state = 'open'", (req.params as any).id, o.orgId)
    if (!a) throw new HttpError(404, 'NOT_FOUND', 'Alert not found or already handled.')
    run("UPDATE alerts SET state = 'ack' WHERE id = ?", a.id)
    audit(o.orgId, 'user', ctx.userId, 'alert.acknowledged', 'alert', a.id, `Alert acknowledged: ${a.message}`)
    return { ok: true }
  })

  app.post('/api/v1/alerts/:id/resolve', async (req) => {
    const ctx = requireAuth(req)
    const o = requirePermission(ctx, 'reports.read')
    const a = get("SELECT * FROM alerts WHERE id = ? AND org_id = ?", (req.params as any).id, o.orgId)
    if (!a) throw new HttpError(404, 'NOT_FOUND', 'Alert not found.')
    run("UPDATE alerts SET state = 'resolved', last_at = ? WHERE id = ?", nowIso(), a.id)
    audit(o.orgId, 'user', ctx.userId, 'alert.resolved', 'alert', a.id, `Alert resolved manually: ${a.message}`)
    return { ok: true }
  })

  // ----- Internal operations endpoint (staff token, disabled unless VF_OPS_TOKEN is set) -----
  app.get('/api/v1/internal/health', async (req) => {
    const expected = process.env.VF_OPS_TOKEN
    if (!expected) throw new HttpError(404, 'NOT_FOUND', 'Not found.')
    const token = String(req.headers['x-ops-token'] || '')
    if (token !== expected) throw new HttpError(401, 'UNAUTHORIZED', 'Staff token required.')
    const onlineCut = new Date(Date.now() - 90000).toISOString()
    return {
      ok: true, version: '1.0.0', uptimeSeconds: Math.round(process.uptime()),
      database: {
        users: get('SELECT COUNT(*) AS c FROM users')?.c || 0,
        organisations: get('SELECT COUNT(*) AS c FROM organisations')?.c || 0,
        activeScreens: get("SELECT COUNT(*) AS c FROM screens WHERE status = 'active'")?.c || 0,
        onlineScreens: get("SELECT COUNT(*) AS c FROM screens WHERE status = 'active' AND last_seen_at >= ?", onlineCut)?.c || 0,
        releases: get('SELECT COUNT(*) AS c FROM releases')?.c || 0,
        pendingApprovals: get("SELECT COUNT(*) AS c FROM approval_requests WHERE status = 'pending'")?.c || 0,
        queuedCommands: get("SELECT COUNT(*) AS c FROM commands WHERE state = 'queued'")?.c || 0,
        openAlerts: get("SELECT COUNT(*) AS c FROM alerts WHERE state != 'resolved'")?.c || 0,
      },
      memoryMb: Math.round(process.memoryUsage().rss / 1048576),
      serverTime: nowIso(),
    }
  })
}
