import React, { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Monitor, Plus, RefreshCw, Search, Wifi, WifiOff, Terminal, Unlink, ArrowLeft, AlertTriangle, PlayCircle, Volume2, MapPin, Clock } from 'lucide-react'
import { api, fmtBytes, fmtDateTime, timeAgo } from '../api'
import { useApp } from '../App'
import { ScaledScene } from '@renderer/SceneRenderer.tsx'
import { getAssetUrl } from '../assets'
import { useLoad, Modal, Field, ErrorState, Spinner, EmptyState, PageHeader, StatusPill, Tabs, ConfirmDialog, useToast } from '../ui'

function connTone(c: string) { return c === 'online' ? 'success' : c === 'never_connected' ? 'neutral' : 'warning' }
function deliveryTone(d: string) { return d === 'applied' ? 'success' : d === 'attention' ? 'danger' : d === 'no_content' ? 'neutral' : 'info' }

export function ScreensPage() {
  const { me, locationId } = useApp()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState(params.get('status') || '')
  const [addOpen, setAddOpen] = useState(params.get('add') === '1')
  const { data, error, loading, reload } = useLoad<any>(() => api(`/screens?${new URLSearchParams({ ...(search ? { search } : {}), ...(status ? { status } : {}), ...(locationId !== 'all' ? { locationId } : {}) })}`), [search, status, locationId])
  useEffect(() => { const t = setInterval(reload, 12000); return () => clearInterval(t) }, [reload])
  useEffect(() => { if (params.get('add') === '1') { setAddOpen(true); params.delete('add'); setParams(params, { replace: true }) } }, [params, setParams])

  return (
    <div className="stack-lg">
      <PageHeader title="Screens" subtitle="Paired displays, real connection state and release delivery." actions={<>
        <button className="btn btn-ghost btn-sm" onClick={reload}><RefreshCw size={15} /> Refresh</button>
        <button className="btn btn-primary btn-sm" onClick={() => setAddOpen(true)}><Plus size={15} /> Add screen</button>
      </>} />
      <div className="toolbar">
        <div className="search-box"><Search size={16} /><input placeholder="Search name, outlet, model…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search screens" /></div>
        <select className="input input-sm" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
          <option value="">All statuses</option>
          <option value="online">Online</option>
          <option value="offline">Offline</option>
          <option value="never">Never connected</option>
          <option value="updating">Updating / pending</option>
          <option value="attention">Needs attention</option>
          <option value="no_content">No content</option>
        </select>
      </div>
      {error ? <ErrorState message={error} onRetry={reload} /> : null}
      {loading && !data ? <Spinner /> : null}
      {data && data.screens.length === 0 ? (
        <EmptyState icon={<Monitor size={28} />} title={search || status ? 'No screens match these filters' : 'No screens paired yet'}
          text="Open the player app on a TV browser, laptop or tablet, note the 6-character code, then add it here."
          action={<button className="btn btn-primary" onClick={() => setAddOpen(true)}><Plus size={16} /> Add screen</button>} />
      ) : null}
      {data && data.screens.length > 0 ? (
        <div className="screen-grid">
          {data.screens.map((s: any) => (
            <Link to={`/screens/${s.id}`} key={s.id} className="card screen-card">
              <div className="screen-card-top">
                <div className="screen-name"><Monitor size={18} /><div><strong>{s.name}</strong><small><MapPin size={12} /> {s.locationName}</small></div></div>
                <StatusPill tone={connTone(s.status.connection)}>{s.status.connection === 'online' ? 'Online' : s.status.connection === 'never_connected' ? 'Never connected' : 'Offline'}</StatusPill>
              </div>
              <div className="screen-preview-box">
                {s.preview && s.preview.items?.length > 0 ? (() => {
                  const it = s.preview.items[0]
                  if (it.type === 'image') return <img src={`/api/v1/assets/${it.assetId}/file`} alt="" loading="lazy" />
                  if (it.type === 'design' && it.scene) return <ScaledScene scene={it.scene} menus={{}} getAssetUrl={getAssetUrl} />
                  if (it.type === 'menu' && it.menu) return <ScaledScene scene={{ schema: 'vf-scene/1', width: s.orientation === 'portrait' ? 1080 : 1920, height: s.orientation === 'portrait' ? 1920 : 1080, background: { type: 'color', color: '#0b1220' }, layers: [{ id: 'm', type: 'menu', x: 60, y: 60, w: s.orientation === 'portrait' ? 960 : 1800, h: s.orientation === 'portrait' ? 1800 : 960, menuVersionId: it.menu.menuVersionId, columns: 2, showPrice: true, showDescription: true, accentColor: '#f5b942' }] }} menus={{ [it.menu.menuVersionId]: it.menu }} getAssetUrl={getAssetUrl} />
                  return <div className="preview-fallback"><PlayCircle size={26} /><span>{it.label}</span></div>
                })() : <div className="preview-fallback"><Monitor size={26} /><span>No content published</span></div>}
                <span className="preview-tag">Published preview</span>
              </div>
              <div className="screen-card-info">
                <div className="screen-line"><span>{s.defaultPlaylistName || 'No playlist'}</span><StatusPill tone={deliveryTone(s.status.delivery)}>{s.status.label}</StatusPill></div>
                <div className="screen-line small"><span>Desired v{s.desiredGeneration} · Applied v{s.appliedGeneration}</span><span><Clock size={12} /> {timeAgo(s.lastSeenAt)}</span></div>
                <div className="screen-line small"><span>{s.currentItem ? `Now: ${s.currentItem.label}` : 'No current item reported'}</span>{s.openAlerts > 0 ? <span className="alert-chip"><AlertTriangle size={12} /> {s.openAlerts}</span> : null}</div>
              </div>
            </Link>
          ))}
        </div>
      ) : null}
      <p className="muted small">Refreshes every 12 seconds. “Online” means a heartbeat arrived within {data?.settings?.offlineThresholdSeconds || 90} seconds.</p>
      {addOpen ? <AddScreenModal onClose={() => setAddOpen(false)} onPaired={(id) => navigate(`/screens/${id}`)} onRefresh={reload} /> : null}
    </div>
  )
}

function AddScreenModal({ onClose, onPaired, onRefresh }: { onClose: () => void; onPaired: (id: string) => void; onRefresh: () => void }) {
  const { me, locationId } = useApp()
  const toast = useToast()
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [loc, setLoc] = useState(locationId !== 'all' ? locationId : (me.locations[0]?.id || ''))
  const [orientation, setOrientation] = useState('landscape')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [paired, setPaired] = useState<any>(null)
  const playerUrl = `${window.location.origin}/player/`

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const r = await api('/screens/pair', { body: { code, name, locationId: loc, orientation } })
      setPaired(r); onRefresh(); toast.push({ tone: 'success', title: 'Screen paired', detail: r.note })
    } catch (err: any) { setError(err.message) } finally { setBusy(false) }
  }

  return (
    <Modal title={paired ? 'Screen paired' : 'Add a screen'} onClose={onClose} footer={paired
      ? <><button className="btn btn-ghost" onClick={onClose}>Close</button><button className="btn btn-primary" onClick={() => onPaired(paired.screenId)}>Open screen</button></>
      : <><button className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit as any} disabled={busy || !code || !name || !loc}>{busy ? 'Pairing…' : 'Pair screen'}</button></>}>
      {paired ? (
        <div className="pair-success">
          <div className="pair-tick">✓</div>
          <p><strong>{paired.name}</strong> is paired. The player receives its credential within a few seconds.</p>
          <p className="muted">Next: publish a playlist to this screen. Until then it shows “Waiting for content”.</p>
          <p className="muted small">{paired.note}</p>
        </div>
      ) : (
        <form onSubmit={submit} className="stack">
          <div className="steps-box">
            <div className="step-row"><span className="step-num">1</span><div><strong>Open the player on the display device</strong><p className="muted">On the TV browser, laptop or tablet visit <a href={playerUrl} target="_blank" rel="noreferrer">{playerUrl}</a>. The player shows a 6-character code that expires after 8 minutes.</p></div></div>
            <div className="step-row"><span className="step-num">2</span><div><strong>Enter the code shown on that screen</strong><p className="muted">Only a signed-in member with device permission can claim the code, and it works once.</p></div></div>
            <div className="step-row"><span className="step-num">3</span><div><strong>Name the screen and choose its outlet</strong><p className="muted">The player must be on the same network as this browser to use this local URL. For TVs on other networks, deploy the API publicly over HTTPS.</p></div></div>
          </div>
          {error ? <div className="form-error" role="alert">{error}</div> : null}
          <div className="form-row-2">
            <Field label="Pairing code" required><input className="input code-input" value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))} placeholder="ABC234" autoFocus autoComplete="off" maxLength={6} /></Field>
            <Field label="Screen name" required><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Counter Menu TV" maxLength={120} /></Field>
          </div>
          <div className="form-row-2">
            <Field label="Outlet" required><select className="input" value={loc} onChange={(e) => setLoc(e.target.value)}>{me.locations.map((l: any) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
            <Field label="Orientation" hint="Portrait uses a 1080×1920 layout."><select className="input" value={orientation} onChange={(e) => setOrientation(e.target.value)}><option value="landscape">Landscape</option><option value="portrait">Portrait</option></select></Field>
          </div>
        </form>
      )}
    </Modal>
  )
}

export function ScreenDetailPage() {
  const { id } = useParams()
  const { me, hasPerm } = useApp()
  const toast = useToast()
  const navigate = useNavigate()
  const { data, error, loading, reload } = useLoad<any>(() => api(`/screens/${id}`), [id])
  const [tab, setTab] = useState('summary')
  const [confirm, setConfirm] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [edit, setEdit] = useState<any>(null)

  useEffect(() => { const t = setInterval(reload, 10000); return () => clearInterval(t) }, [reload])
  useEffect(() => { if (data && !edit) setEdit({ name: data.screen.name, orientation: data.screen.orientation, orientationMode: data.screen.orientationMode, locationId: data.screen.locationId }) }, [data, edit])

  if (loading && !data) return <Spinner />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null
  const s = data.screen

  const run = async (fn: () => Promise<any>, okTitle: string) => {
    setBusy(true)
    try { const r = await fn(); toast.push({ tone: 'success', title: okTitle, detail: r?.note }); reload() } catch (e: any) { toast.push({ tone: 'error', title: 'Action failed', detail: e.message }) } finally { setBusy(false); setConfirm(null) }
  }
  const command = (action: string) => run(() => api(`/screens/${s.id}/commands`, { body: { action } }), 'Command queued')
  const saveEdit = async () => {
    try {
      const r = await api(`/screens/${s.id}`, { method: 'PATCH', body: edit })
      toast.push({ tone: 'success', title: 'Screen updated', detail: r.note }); reload()
    } catch (e: any) { toast.push({ tone: 'error', title: 'Could not update screen', detail: e.message }) }
  }
  const unpair = () => run(() => api(`/screens/${s.id}/unpair`, { method: 'POST', body: {} }), 'Screen unpaired').then(() => navigate('/screens'))
  const canManage = hasPerm('devices.manage'); const canCommand = hasPerm('devices.command')

  const previewScene = (it: any) => {
    if (it.type === 'design') return it.scene
    if (it.type === 'menu') return { schema: 'vf-scene/1', width: s.orientation === 'portrait' ? 1080 : 1920, height: s.orientation === 'portrait' ? 1920 : 1080, background: { type: 'color', color: '#0b1220' }, layers: [{ id: 'm', type: 'menu', x: 60, y: 60, w: s.orientation === 'portrait' ? 960 : 1800, h: s.orientation === 'portrait' ? 1800 : 960, menuVersionId: it.menu.menuVersionId, columns: 2, showPrice: true, showDescription: true, accentColor: '#f5b942' }] }
    return null
  }

  return (
    <div className="stack-lg">
      <Link to="/screens" className="back-link"><ArrowLeft size={15} /> Screens</Link>
      <PageHeader title={s.name} subtitle={<span className="inline-badges">{s.locationName} · <StatusPill tone={connTone(s.statusInfo.connection)}>{s.statusInfo.connection === 'online' ? 'Online' : s.statusInfo.connection === 'never_connected' ? 'Never connected' : 'Offline'}</StatusPill> <StatusPill tone={deliveryTone(s.statusInfo.delivery)}>{s.statusInfo.label}</StatusPill></span>}
        actions={<>
          <button className="btn btn-ghost btn-sm" onClick={reload}><RefreshCw size={15} /> Refresh</button>
          {canCommand ? <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => command('sync_now')}><RefreshCw size={15} /> Sync now</button> : null}
        </>} />

      {data.alerts.length > 0 ? <div className="banner banner-warn"><AlertTriangle size={17} /><div>{data.alerts.map((a: any) => <div key={a.id}><strong>{a.type.replace(/_/g, ' ')}:</strong> {a.message} <small>({timeAgo(a.lastAt)})</small></div>)}</div></div> : null}
      {s.sync?.lastError ? <div className="banner banner-danger"><AlertTriangle size={17} /><div><strong>Last sync error:</strong> {s.sync.lastError}</div></div> : null}

      <Tabs active={tab} onChange={setTab} tabs={[
        { key: 'summary', label: 'Summary' }, { key: 'content', label: 'Assigned content' }, { key: 'device', label: 'Device information' }, { key: 'history', label: 'History & commands' },
      ]} />

      {tab === 'summary' ? (
        <div className="detail-grid">
          <section className="card">
            <div className="card-head"><div><h2>Last reported playback</h2><p className="muted">Reported by the player. Not a live screen capture.</p></div></div>
            <div className="detail-preview">
              {s.currentItem ? <div className="now-playing"><PlayCircle size={22} /><div><strong>{s.currentItem.label}</strong><small>{s.currentItem.type} · started {timeAgo(s.currentItem.startedAt)} · source: {s.activeSource || '—'}</small></div></div> : <p className="muted">The player has not reported a current item yet.</p>}
            </div>
            <dl className="kv">
              <div><dt>Connection</dt><dd>{s.statusInfo.connection === 'online' ? 'Online' : s.statusInfo.connection === 'never_connected' ? 'Never connected' : 'Offline'} (last heartbeat {s.lastSeenAt ? `${timeAgo(s.lastSeenAt)} · ${fmtDateTime(s.lastSeenAt)}` : 'never'})</dd></div>
              <div><dt>Delivery</dt><dd>{s.statusInfo.label}. Desired generation {s.desiredGeneration}, applied generation {s.appliedGeneration}{s.appliedAt ? ` (${fmtDateTime(s.appliedAt)})` : ''}.</dd></div>
              <div><dt>Default playlist</dt><dd>{s.defaultPlaylistName || 'None assigned'}</dd></div>
              <div><dt>Orientation</dt><dd>{s.orientation} · mode {s.orientationMode}</dd></div>
              <div><dt>Note</dt><dd>Offline does not mean playback stopped. The player keeps playing its last verified local release and reports again on reconnect.</dd></div>
            </dl>
          </section>
          <section className="card">
            <div className="card-head"><div><h2>Screen settings</h2><p className="muted">Rename, re-orient or move to another outlet.</p></div></div>
            {edit ? (
              <div className="stack">
                <Field label="Screen name"><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} maxLength={120} /></Field>
                <div className="form-row-2">
                  <Field label="Orientation"><select className="input" value={edit.orientation} onChange={(e) => setEdit({ ...edit, orientation: e.target.value })}><option value="landscape">Landscape</option><option value="portrait">Portrait</option></select></Field>
                  <Field label="Orientation mode"><select className="input" value={edit.orientationMode} onChange={(e) => setEdit({ ...edit, orientationMode: e.target.value })}><option value="fixed">Fixed</option><option value="auto">Auto (from reported screen)</option></select></Field>
                </div>
                <Field label="Outlet" hint="Moving a screen recompiles its content for the new outlet’s menu prices and stops cross-outlet content assumptions.">
                  <select className="input" value={edit.locationId} onChange={(e) => setEdit({ ...edit, locationId: e.target.value })}>{me.locations.map((l: any) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
                </Field>
                <div className="row"><button className="btn btn-primary btn-sm" disabled={!canManage} onClick={saveEdit}>Save changes</button>{!canManage ? <span className="muted small">Requires device management permission.</span> : null}</div>
              </div>
            ) : null}
            <hr />
            {canManage ? <button className="btn btn-danger-ghost btn-sm" onClick={() => setConfirm('unpair')}><Unlink size={15} /> Unpair and retire screen</button> : null}
          </section>
        </div>
      ) : null}

      {tab === 'content' ? (
        <div className="stack-lg">
          <section className="card">
            <div className="card-head"><div><h2>Published content preview</h2><p className="muted">Derived from the desired manifest. Change content from Playlists, Menus or Schedule.</p></div><Link to="/playlists" className="link-btn">Edit playlists</Link></div>
            {data.preview?.items?.length ? (
              <div className="preview-strip">
                {data.preview.items.map((it: any, i: number) => {
                  const scene = previewScene(it)
                  return (
                    <div key={i} className="preview-item">
                      <div className="preview-item-frame">
                        {it.type === 'image' ? <img src={`/api/v1/assets/${it.assetId}/file`} alt={it.label} /> : null}
                        {it.type === 'video' ? <video src={`/api/v1/assets/${it.assetId}/file`} muted preload="metadata" /> : null}
                        {scene ? <ScaledScene scene={scene} menus={{ ...(it.menu ? { [it.menu.menuVersionId]: it.menu } : {}) }} getAssetUrl={getAssetUrl} /> : null}
                      </div>
                      <span>{it.type} · {it.label} · {Math.round((it.durationMs || 0) / 1000)}s</span>
                    </div>
                  )
                })}
              </div>
            ) : <p className="muted">No content is assigned to this screen yet. Publish a playlist to it.</p>}
          </section>
          <div className="detail-grid">
            <section className="card">
              <div className="card-head"><div><h2>Default playlist</h2><p className="muted">Active when no schedule window matches.</p></div></div>
              {data.manifestSummary?.defaultPlaylist ? <p><strong>{data.manifestSummary.defaultPlaylist.name}</strong> · {data.manifestSummary.defaultPlaylist.entries} item(s) in the current release.</p> : <p className="muted">No default playlist in the current release.</p>}
              <p className="muted small">To change it, edit the playlist and use “Publish” → choose this screen.</p>
            </section>
            <section className="card">
              <div className="card-head"><div><h2>Scheduled rules</h2><p className="muted">Compiled into the current release; evaluated on the device using its local clock and the rule timezone.</p></div><Link to="/schedule" className="link-btn">Open calendar</Link></div>
              {data.manifestSummary?.schedules?.length ? data.manifestSummary.schedules.map((sc: any) => (
                <div key={sc.id} className="rule-row"><CalendarIcon /><div><strong>{sc.name}</strong><small>{sc.rule.recurrence} · {sc.rule.startTime}–{sc.rule.endTime} · {sc.rule.timezone} · priority {sc.rule.priority} · playlist “{sc.playlistName}”</small></div></div>
              )) : <p className="muted">No active schedule rules target this screen.</p>}
            </section>
          </div>
          <section className="card">
            <div className="card-head"><div><h2>Cached manifest assets</h2><p className="muted">Files the player downloads and verifies before activation.</p></div></div>
            {data.manifestSummary?.assets?.length ? <div className="table-wrap"><table className="table"><thead><tr><th>Asset</th><th>Kind</th><th>Size</th></tr></thead><tbody>{data.manifestSummary.assets.map((a: any) => <tr key={a.id}><td>{a.name}</td><td>{a.kind}</td><td>{fmtBytes(a.sizeBytes)}</td></tr>)}</tbody></table></div> : <p className="muted">No assets required by the current release.</p>}
          </section>
        </div>
      ) : null}

      {tab === 'device' ? (
        <div className="detail-grid">
          <section className="card">
            <div className="card-head"><div><h2>Reported device information</h2><p className="muted">Only values the player legitimately reported. Unavailable fields stay “Not available”.</p></div></div>
            <dl className="kv">
              <div><dt>Platform</dt><dd>{s.platform || 'Not available'}</dd></div>
              <div><dt>Model / device</dt><dd>{s.model || 'Not available (browser does not expose it)'}</dd></div>
              <div><dt>OS / firmware</dt><dd>{s.osVersion || 'Not available'}</dd></div>
              <div><dt>Player app version</dt><dd>{s.appVersion || 'Not reported'}</dd></div>
              <div><dt>Screen resolution</dt><dd>{s.width && s.height ? `${s.width} × ${s.height}` : 'Not reported'}</dd></div>
              <div><dt>Storage free</dt><dd>{s.freeBytes != null ? fmtBytes(s.freeBytes) : 'Not available'}</dd></div>
              <div><dt>Cached content</dt><dd>{s.cacheBytes != null ? fmtBytes(s.cacheBytes) : 'Not reported'}</dd></div>
              <div><dt>Capabilities</dt><dd><code className="code-inline">{JSON.stringify(s.capabilities || {})}</code></dd></div>
              <div><dt>Device time reported</dt><dd>{s.deviceTime ? fmtDateTime(s.deviceTime) : '—'}</dd></div>
            </dl>
          </section>
          <section className="card">
            <div className="card-head"><div><h2>Support notes</h2></div></div>
            <p>This is the browser player. Autoplay with sound may need a user gesture on some browsers, and a closed browser cannot be started remotely. Use an Android TV / Google TV native build for kiosk boot and restart support (see Help & limitations).</p>
            <p className="muted">A web player is not a certified TV app and cannot restart the device.</p>
          </section>
        </div>
      ) : null}

      {tab === 'history' ? (
        <div className="stack-lg">
          <div className="detail-grid">
            <section className="card">
              <div className="card-head"><div><h2>Release history</h2><p className="muted">Desired vs applied generations for this screen.</p></div></div>
              {data.history.length === 0 ? <p className="muted">No releases have targeted this screen yet.</p> : (
                <div className="table-wrap"><table className="table"><thead><tr><th>Release</th><th>Generation</th><th>Status</th><th>Created</th><th>Applied</th><th>Error</th></tr></thead><tbody>
                  {data.history.map((h: any) => <tr key={h.id}><td><Link to="/releases" className="link-btn">v{h.versionNo}</Link> <small className="muted">{h.source.replace(/_/g, ' ')}</small></td><td>{h.generation}</td><td><StatusPill tone={h.status === 'applied' ? 'success' : h.status === 'superseded' ? 'neutral' : 'info'}>{h.status}</StatusPill></td><td>{fmtDateTime(h.createdAt)}</td><td>{h.appliedAt ? fmtDateTime(h.appliedAt) : '—'}</td><td>{h.error || ''}</td></tr>)}
                </tbody></table></div>
              )}
            </section>
            <section className="card">
              <div className="card-head"><div><h2>Remote operations</h2><p className="muted">Commands are queued and run only if still valid when the player polls.</p></div></div>
              {canCommand ? (
                <div className="cmd-grid">
                  <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => command('sync_now')}><RefreshCw size={15} /> Sync now</button>
                  <button className="btn btn-secondary btn-sm" disabled={busy || s.platform !== 'web' && !s.platform} onClick={() => setConfirm('restart_player')}><Terminal size={15} /> Restart player app</button>
                  <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setConfirm('clear_cache')}><WifiOff size={15} /> Clear obsolete cache</button>
                  <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => command('request_logs')}><Wifi size={15} /> Request diagnostics</button>
                </div>
              ) : <p className="muted">Your role cannot send remote commands.</p>}
              <p className="muted small">Device reboot and arbitrary remote shell are not offered. Restart player reloads the player page; on TV hardware it depends on the platform adapter.</p>
              {data.commands.length > 0 ? (
                <div className="table-wrap"><table className="table"><thead><tr><th>Command</th><th>State</th><th>Queued</th><th>Result</th></tr></thead><tbody>
                  {data.commands.map((c: any) => <tr key={c.id}><td>{c.action}</td><td><StatusPill tone={c.state === 'succeeded' ? 'success' : c.state === 'failed' ? 'danger' : c.state === 'expired' ? 'neutral' : 'info'}>{c.state}</StatusPill></td><td>{fmtDateTime(c.createdAt)}</td><td><code className="code-inline">{c.result ? JSON.stringify(c.result) : '—'}</code></td></tr>)}
                </tbody></table></div>
              ) : null}
            </section>
          </div>
          <div className="detail-grid">
            <section className="card">
              <div className="card-head"><div><h2>Sync events</h2></div></div>
              {data.events.length === 0 ? <p className="muted">No sync events reported yet.</p> : <div className="table-wrap"><table className="table"><thead><tr><th>Phase</th><th>Generation</th><th>Status</th><th>Received</th><th>Error</th></tr></thead><tbody>{data.events.slice(0, 15).map((e: any) => <tr key={e.id}><td>{e.phase}</td><td>{e.generation ?? '—'}</td><td>{e.status}</td><td>{timeAgo(e.receivedAt)}</td><td>{e.error || ''}</td></tr>)}</tbody></table></div>}
            </section>
            <section className="card">
              <div className="card-head"><div><h2>Recent playback evidence</h2><p className="muted">Proof-of-play events reported by the device.</p></div></div>
              {data.playback.length === 0 ? <p className="muted">No playback events reported yet.</p> : <div className="table-wrap"><table className="table"><thead><tr><th>Item</th><th>Event</th><th>Started</th><th>Reported</th></tr></thead><tbody>{data.playback.slice(0, 12).map((p: any) => <tr key={p.id}><td>{p.itemLabel} <small className="muted">({p.itemType})</small></td><td>{p.eventType}</td><td>{p.startedAt ? fmtDateTime(p.startedAt) : '—'}</td><td>{timeAgo(p.receivedAt)}</td></tr>)}</tbody></table></div>}
            </section>
          </div>
        </div>
      ) : null}

      {confirm === 'unpair' ? (
        <ConfirmDialog title="Unpair and retire this screen?" danger confirmLabel="Unpair screen" busy={busy} onCancel={() => setConfirm(null)} onConfirm={unpair}
          message={<><p>Its cloud credential is revoked immediately and queued commands are cancelled. When the player next connects, it clears its pairing and shows a new code.</p><p className="muted">If the screen is offline, its local cached content cannot be erased remotely until it reconnects. Playback may continue on the device in the meantime.</p></>} />
      ) : null}
      {confirm === 'clear_cache' ? (
        <ConfirmDialog title="Clear obsolete cache?" busy={busy} onCancel={() => setConfirm(null)} onConfirm={() => command('clear_cache')}
          message={<p>The player deletes cached files that are not part of its active or candidate release. Active content is kept.</p>} />
      ) : null}
      {confirm === 'restart_player' ? (
        <ConfirmDialog title="Restart the player app?" busy={busy} onCancel={() => setConfirm(null)} onConfirm={() => command('restart_player')}
          message={<p>The player reloads its interface. Playback resumes from the last verified release. If the command arrives late (after expiry), it is ignored.</p>} />
      ) : null}
    </div>
  )
}

function CalendarIcon() { return <Clock size={17} /> }
