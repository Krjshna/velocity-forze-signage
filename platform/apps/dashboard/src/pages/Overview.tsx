import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { Monitor, Wifi, WifiOff, RefreshCw, AlertTriangle, CheckSquare, Rocket, Store, HardDrive, Plus, CheckCircle2, ChevronRight, ImagePlus } from 'lucide-react'
import { api, fmtBytes, timeAgo } from '../api'
import { useApp } from '../App'
import { useLoad, ErrorState, Spinner, EmptyState, PageHeader, StatusPill } from '../ui'

export default function OverviewPage() {
  const { me, locationId, refreshMe } = useApp()
  const [dismissed, setDismissed] = useState(() => localStorage.getItem('vf_checklist_dismissed') === '1')
  const { data, error, loading, reload } = useLoad<any>(() => api('/overview'), [locationId])

  if (loading && !data) return <Spinner label="Loading overview…" />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null
  const c = data.counts
  const setupItems = [
    { key: 'hasLocation', label: 'Create your first outlet', done: data.setup.hasLocation, to: '/locations' },
    { key: 'hasScreen', label: 'Open the player and pair a screen', done: data.setup.hasScreen, to: '/screens?add=1' },
    { key: 'hasMedia', label: 'Upload media or a logo', done: data.setup.hasMedia, to: '/media' },
    { key: 'hasPlaylist', label: 'Build a playlist with your media and menu', done: data.setup.hasPlaylist, to: '/playlists' },
    { key: 'hasPublished', label: 'Publish to a screen', done: data.setup.hasPublished, to: '/playlists' },
    { key: 'hasApplied', label: 'Confirm the screen applied the release', done: data.setup.hasApplied, to: '/screens' },
  ]
  const setupDone = setupItems.every((s) => s.done)
  const kpis = [
    { label: 'Active screens', value: c.total, icon: <Monitor size={18} />, to: '/screens', tone: 'blue' },
    { label: 'Online now', value: c.online, icon: <Wifi size={18} />, to: '/screens', tone: 'green' },
    { label: 'Offline', value: c.offline, icon: <WifiOff size={18} />, to: '/screens?status=offline', tone: c.offline > 0 ? 'amber' : 'neutral' },
    { label: 'Never connected', value: c.neverConnected, icon: <Monitor size={18} />, to: '/screens?status=never', tone: 'neutral' },
    { label: 'Up to date', value: c.upToDate, icon: <CheckCircle2 size={18} />, to: '/screens', tone: 'green' },
    { label: 'Updating', value: c.updating, icon: <RefreshCw size={18} />, to: '/screens?status=updating', tone: 'blue' },
    { label: 'Needs attention', value: c.attention, icon: <AlertTriangle size={18} />, to: '/screens?status=attention', tone: c.attention > 0 ? 'red' : 'neutral' },
    { label: 'Pending approvals', value: data.pendingApprovals, icon: <CheckSquare size={18} />, to: '/approvals', tone: data.pendingApprovals > 0 ? 'amber' : 'neutral' },
  ]
  const storagePct = Math.min(100, Math.round((data.storage.usedBytes / data.storage.quotaBytes) * 100))

  return (
    <div className="stack-lg">
      <PageHeader
        title={`Good day, ${me.user.name.split(' ')[0]}`}
        subtitle={`${me.org?.name} · ${me.locations.length > 1 ? (locationId === 'all' ? 'All outlets' : me.locations.find((l: any) => l.id === locationId)?.name) : me.locations[0]?.name} · times shown in your browser locale`}
        actions={<>
          <button className="btn btn-ghost btn-sm" onClick={reload}><RefreshCw size={15} /> Refresh</button>
          <Link to="/playlists" className="btn btn-primary btn-sm"><Rocket size={15} /> Publish content</Link>
        </>}
      />

      {!setupDone && !dismissed ? (
        <section className="card setup-card">
          <div className="card-head">
            <div><h2>Set up your first screen</h2><p className="muted">Six steps from empty workspace to verified playback. Each step opens the real page.</p></div>
            <button className="link-btn" onClick={() => { setDismissed(true); localStorage.setItem('vf_checklist_dismissed', '1') }}>Dismiss</button>
          </div>
          <div className="setup-grid">
            {setupItems.map((s) => (
              <Link key={s.key} to={s.to} className={`setup-step ${s.done ? 'done' : ''}`}>
                <span className="setup-check">{s.done ? <CheckCircle2 size={18} /> : <span className="setup-num" />}</span>
                <span>{s.label}</span>
                <ChevronRight size={15} />
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      <div className="kpi-grid">
        {kpis.map((k) => (
          <Link key={k.label} to={k.to} className={`kpi kpi-${k.tone}`}>
            <span className="kpi-icon">{k.icon}</span>
            <span className="kpi-value">{k.value}</span>
            <span className="kpi-label">{k.label}</span>
          </Link>
        ))}
      </div>

      <div className="ov-grid">
        <section className="card">
          <div className="card-head"><div><h2>Screens</h2><p className="muted">Live connection and delivery state from real heartbeats.</p></div><Link to="/screens" className="link-btn">View all</Link></div>
          {data.screensPreview.length === 0 ? (
            <EmptyState icon={<Monitor size={26} />} title="No screens yet" text="Open the player app on your display device, then pair it with the code shown on screen." action={<Link to="/screens?add=1" className="btn btn-primary btn-sm"><Plus size={15} /> Add your first screen</Link>} />
          ) : (
            <div className="mini-screen-list">
              {data.screensPreview.map((s: any) => (
                <Link key={s.id} to={`/screens/${s.id}`} className="mini-screen">
                  <span className="mini-screen-ico"><Monitor size={18} /></span>
                  <span className="mini-screen-main"><strong>{s.name}</strong><small>{s.locationName} · {s.currentItem ? `Playing: ${s.currentItem.label}` : 'No current item reported'}</small></span>
                  <StatusPill tone={s.status.connection === 'online' ? 'success' : s.status.connection === 'never_connected' ? 'neutral' : 'warning'}>{s.status.label}</StatusPill>
                </Link>
              ))}
            </div>
          )}
        </section>

        <section className="card">
          <div className="card-head"><div><h2>Last release</h2><p className="muted">A published release is desired content, not proof of playback.</p></div><Link to="/releases" className="link-btn">All releases</Link></div>
          {data.releases.last ? (
            <div className="release-mini">
              <div className="release-badge">v{data.releases.last.versionNo}</div>
              <div>
                <strong>{data.releases.last.targets} screen target(s) · {data.releases.last.applied} applied</strong>
                <p className="muted">By {data.releases.last.actor} · {timeAgo(data.releases.last.createdAt)} · source: {data.releases.last.source.replace(/_/g, ' ')}</p>
                <div className="progress"><span style={{ width: `${data.releases.last.targets ? (data.releases.last.applied / data.releases.last.targets) * 100 : 0}%` }} /></div>
              </div>
            </div>
          ) : <EmptyState icon={<Rocket size={26} />} title="Nothing published yet" text="Create a playlist with at least one item, then publish it to a screen." action={<Link to="/playlists" className="btn btn-secondary btn-sm">Go to playlists</Link>} />}
          <div className="ov-substats">
            <div><strong>{data.playbackStarts7d}</strong><span>playback starts reported (7 days)</span></div>
            <div><strong>{data.releases.total}</strong><span>releases published in total</span></div>
          </div>
        </section>

        <section className="card">
          <div className="card-head"><div><h2>Outlets</h2><p className="muted">Screen health per outlet in your scope.</p></div><Link to="/locations" className="link-btn">Manage</Link></div>
          {data.locations.length === 0 ? <EmptyState icon={<Store size={26} />} title="No outlets" action={<Link to="/locations" className="btn btn-primary btn-sm">Add an outlet</Link>} /> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Outlet</th><th>Screens</th><th>Online</th><th>Offline</th><th>Up to date</th><th>Attention</th></tr></thead>
                <tbody>
                  {data.locations.map((l: any) => (
                    <tr key={l.id}><td><strong>{l.name}</strong></td><td>{l.screenCount}</td><td>{l.online}</td><td>{l.offline}</td><td>{l.upToDate}</td><td>{l.attention > 0 ? <StatusPill tone="danger">{l.attention}</StatusPill> : '0'}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card">
          <div className="card-head"><div><h2>Alerts & storage</h2><p className="muted">Open alerts and media quota usage.</p></div><Link to="/reports" className="link-btn">Reports</Link></div>
          <div className="storage-row"><HardDrive size={18} /><div className="storage-bar"><span style={{ width: `${storagePct}%` }} /></div><span>{fmtBytes(data.storage.usedBytes)} / {fmtBytes(data.storage.quotaBytes)}</span></div>
          {data.alerts.length === 0 ? <p className="muted small">No open alerts. Offline screens raise an alert after the configured delay.</p> : (
            <div className="alert-list">
              {data.alerts.map((a: any) => (
                <Link key={a.id} to={a.screenId ? `/screens/${a.screenId}` : '/reports'} className="alert-row">
                  <AlertTriangle size={16} /><span>{a.message}</span><small>{timeAgo(a.lastAt)}</small>
                </Link>
              ))}
            </div>
          )}
          <div className="ov-substats">
            <div><strong>{data.pendingApprovals}</strong><span>approvals waiting</span></div>
            <div><Link to="/menus/change" className="link-btn"><ImagePlus size={14} /> Quick availability & price</Link></div>
          </div>
        </section>
      </div>

      <section className="card">
        <div className="card-head"><div><h2>Recent activity</h2><p className="muted">Audit trail for this organisation.</p></div></div>
        {data.recentActivity.length === 0 ? <p className="muted">No activity yet.</p> : (
          <ul className="activity-list">
            {data.recentActivity.map((a: any) => (
              <li key={a.id}><span className="activity-dot" /><div><strong>{a.summary}</strong><small>{a.actor} · {timeAgo(a.createdAt)} · {a.action}</small></div></li>
            ))}
          </ul>
        )}
      </section>
      <button className="hidden-btn" onClick={refreshMe} aria-hidden="true" tabIndex={-1} />
    </div>
  )
}
