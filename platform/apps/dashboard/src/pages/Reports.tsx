import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, RefreshCw, BarChart3, AlertTriangle, Search } from 'lucide-react'
import { api, fmtBytes, fmtDateTime, timeAgo } from '../api'
import { useApp } from '../App'
import { useLoad, ErrorState, Spinner, EmptyState, PageHeader, StatusPill, Tabs, useToast } from '../ui'

export default function ReportsPage() {
  const { hasPerm } = useApp()
  const [tab, setTab] = useState('health')
  const tabs = [
    { key: 'health', label: 'Device health' }, { key: 'delivery', label: 'Release delivery' }, { key: 'playback', label: 'Playback' },
    { key: 'storage', label: 'Storage' }, { key: 'alerts', label: 'Alerts' }, { key: 'audit', label: 'Audit log' },
  ].filter((t) => t.key !== 'audit' || hasPerm('audit.read'))
  return (
    <div className="stack-lg">
      <PageHeader title="Reports" subtitle="Actual telemetry and records. Unknown values stay blank instead of being estimated." />
      <Tabs active={tab} onChange={setTab} tabs={tabs} />
      {tab === 'health' ? <HealthReport /> : tab === 'delivery' ? <DeliveryReport /> : tab === 'playback' ? <PlaybackReport /> : tab === 'storage' ? <StorageReport /> : tab === 'alerts' ? <AlertsReport /> : <AuditReport />}
    </div>
  )
}

function ExportLink({ type }: { type: string }) {
  return <a className="btn btn-ghost btn-sm" href={`/api/v1/reports/export?type=${type}`} target="_blank" rel="noreferrer"><Download size={15} /> Export CSV</a>
}

function HealthReport() {
  const { locationId } = useApp()
  const { data, error, loading, reload } = useLoad<any>(() => api('/reports/device-health'), [locationId])
  void locationId
  if (loading && !data) return <Spinner />
  if (error) return <ErrorState message={error} onRetry={reload} />
  return (
    <section className="card">
      <div className="card-head"><div><h2>Device health</h2><p className="muted">Scoped to your outlets. Online = heartbeat within the threshold.</p></div><div className="row"><ExportLink type="device-health" /><button className="btn btn-ghost btn-sm" onClick={reload}><RefreshCw size={15} /></button></div></div>
      {data.rows.length === 0 ? <EmptyState icon={<BarChart3 size={26} />} title="No screens in scope" /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Screen</th><th>Outlet</th><th>Platform</th><th>Connection</th><th>Delivery</th><th>Generation</th><th>Applied release</th><th>Last seen</th><th>Current item</th><th>Last error</th></tr></thead><tbody>
          {data.rows.map((r: any) => (
            <tr key={r.screenId}><td><Link to={`/screens/${r.screenId}`} className="link-btn strong">{r.screen}</Link></td><td>{r.location}</td><td>{r.platform}{r.appVersion ? ` ${r.appVersion}` : ''}</td><td><StatusPill tone={r.connection === 'online' ? 'success' : r.connection === 'never_connected' ? 'neutral' : 'warning'}>{r.connection.replace('_', ' ')}</StatusPill></td><td><StatusPill tone={r.delivery === 'applied' ? 'success' : r.delivery === 'attention' ? 'danger' : 'info'}>{r.delivery.replace('_', ' ')}</StatusPill></td><td>{r.appliedGeneration} / {r.desiredGeneration}</td><td>{r.appliedRelease || '—'}</td><td>{timeAgo(r.lastSeenAt || null)}</td><td>{r.currentItem || '—'}</td><td>{r.lastError || '—'}</td></tr>
          ))}
        </tbody></table></div>
      )}
    </section>
  )
}

function DeliveryReport() {
  const [filter, setFilter] = useState('')
  const { data, error, loading, reload } = useLoad<any>(() => api('/reports/delivery'), [])
  if (loading && !data) return <Spinner />
  if (error) return <ErrorState message={error} onRetry={reload} />
  const rows = data.rows.filter((r: any) => !filter || r.status === filter)
  const applied = data.rows.filter((r: any) => r.applyLatencySeconds !== '')
  const avgLatency = applied.length ? Math.round(applied.reduce((s: number, r: any) => s + Number(r.applyLatencySeconds), 0) / applied.length) : null
  return (
    <section className="card">
      <div className="card-head"><div><h2>Release delivery</h2><p className="muted">Per-target delivery and apply latency (seconds from publish to applied acknowledgement).{avgLatency != null ? ` Average across ${applied.length} applied target(s): ${avgLatency}s.` : ' No applied targets yet.'}</p></div><div className="row"><select className="input input-sm" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter by status"><option value="">All statuses</option><option value="pending">Pending</option><option value="delivered">Delivered</option><option value="verified">Verified</option><option value="applied">Applied</option><option value="failed">Failed</option><option value="superseded">Superseded</option></select><ExportLink type="delivery" /><button className="btn btn-ghost btn-sm" onClick={reload}><RefreshCw size={15} /></button></div></div>
      {rows.length === 0 ? <p className="muted">No delivery rows{filter ? ' with this status' : ' yet'}.</p> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Release</th><th>Source</th><th>Screen</th><th>Gen</th><th>Status</th><th>Published</th><th>Applied</th><th>Latency</th><th>Error</th></tr></thead><tbody>
          {rows.slice(0, 200).map((r: any, i: number) => (
            <tr key={i}><td><strong>{r.version}</strong></td><td>{r.source.replace(/_/g, ' ')}</td><td>{r.screen}</td><td>{r.generation}</td><td><StatusPill tone={r.status === 'applied' ? 'success' : r.status === 'failed' ? 'danger' : r.status === 'superseded' ? 'neutral' : 'info'}>{r.status}</StatusPill></td><td>{fmtDateTime(r.createdAt)}</td><td>{r.appliedAt ? fmtDateTime(r.appliedAt) : '—'}</td><td>{r.applyLatencySeconds !== '' ? `${r.applyLatencySeconds}s` : '—'}</td><td>{r.error || '—'}</td></tr>
          ))}
        </tbody></table></div>
      )}
    </section>
  )
}

function PlaybackReport() {
  const [days, setDays] = useState(7)
  const { data, error, loading, reload } = useLoad<any>(() => api(`/reports/playback?days=${days}`), [days])
  if (loading && !data) return <Spinner />
  if (error) return <ErrorState message={error} onRetry={reload} />
  return (
    <div className="stack-lg">
      <section className="card">
        <div className="card-head"><div><h2>Playback evidence</h2><p className="muted">Events reported by players (proof of play). Counts are real reported events, not estimates.</p></div><div className="row"><select className="input input-sm" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period"><option value={1}>Last 24 hours</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option></select><ExportLink type="playback" /><button className="btn btn-ghost btn-sm" onClick={reload}><RefreshCw size={15} /></button></div></div>
        {data.summary.length === 0 ? <EmptyState icon={<BarChart3 size={26} />} title="No playback events in this period" text="A paired screen that is playing and online reports item starts and ends every few seconds." /> : (
          <div className="table-wrap"><table className="table"><thead><tr><th>Screen</th><th>Items started</th><th>Items ended</th><th>Last event</th></tr></thead><tbody>
            {data.summary.map((s: any) => <tr key={s.screenId}><td><Link to={`/screens/${s.screenId}`} className="link-btn strong">{s.screen}</Link></td><td>{s.started}</td><td>{s.ended}</td><td>{timeAgo(s.lastAt)}</td></tr>)}
          </tbody></table></div>
        )}
      </section>
      {data.events.length > 0 ? (
        <section className="card">
          <div className="card-head"><div><h2>Recent events</h2></div></div>
          <div className="table-wrap"><table className="table"><thead><tr><th>Received</th><th>Screen</th><th>Item</th><th>Type</th><th>Event</th><th>Started</th><th>Ended</th></tr></thead><tbody>
            {data.events.slice(0, 80).map((e: any) => <tr key={e.id}><td>{timeAgo(e.receivedAt)}</td><td>{e.screen}</td><td>{e.itemLabel} <small className="muted">({e.itemType})</small></td><td>{e.eventType}</td><td>{e.eventType === 'started' ? 'Started' : 'Ended'}</td><td>{e.startedAt ? fmtDateTime(e.startedAt) : '—'}</td><td>{e.endedAt ? fmtDateTime(e.endedAt) : '—'}</td></tr>)}
          </tbody></table></div>
        </section>
      ) : null}
    </div>
  )
}

function StorageReport() {
  const { data, error, loading, reload } = useLoad<any>(() => api('/reports/storage'), [])
  if (loading && !data) return <Spinner />
  if (error) return <ErrorState message={error} onRetry={reload} />
  const pct = Math.min(100, Math.round((data.usedBytes / data.quotaBytes) * 100))
  return (
    <div className="stack-lg">
      <section className="card">
        <div className="card-head"><div><h2>Storage</h2><p className="muted">Organisation media quota. Quota blocks new uploads; it is configurable in Settings and is not a priced plan.</p></div><button className="btn btn-ghost btn-sm" onClick={reload}><RefreshCw size={15} /></button></div>
        <div className="storage-row"><strong>{fmtBytes(data.usedBytes)}</strong><div className="storage-bar"><span style={{ width: `${pct}%` }} /></div><span className="muted">{pct}% of {fmtBytes(data.quotaBytes)}</span></div>
        <div className="storage-kinds">
          {Object.entries(data.byKind).map(([k, v]: any) => <div key={k} className="kpi kpi-blue"><span className="kpi-value">{fmtBytes(v.bytes)}</span><span className="kpi-label">{k} · {v.count} file(s)</span></div>)}
          <div className="kpi kpi-neutral"><span className="kpi-value">{fmtBytes(data.archivedBytes)}</span><span className="kpi-label">archived · {data.archivedCount} file(s)</span></div>
        </div>
      </section>
      <section className="card">
        <div className="card-head"><div><h2>Largest files</h2></div></div>
        {data.largest.length === 0 ? <p className="muted">No media uploaded yet.</p> : <div className="table-wrap"><table className="table"><thead><tr><th>Name</th><th>Kind</th><th>Size</th><th>Uploaded</th></tr></thead><tbody>{data.largest.map((a: any) => <tr key={a.id}><td>{a.name}</td><td>{a.kind}</td><td>{fmtBytes(a.sizeBytes)}</td><td>{fmtDateTime(a.createdAt)}</td></tr>)}</tbody></table></div>}
      </section>
    </div>
  )
}

function AlertsReport() {
  const toast = useToast()
  const [state, setState] = useState('open')
  const { data, error, loading, reload } = useLoad<any>(() => api(`/alerts?state=${state}`), [state])
  const act = async (id: string, action: 'ack' | 'resolve') => {
    try { await api(`/alerts/${id}/${action}`, { body: {} }); toast.push({ tone: 'success', title: action === 'ack' ? 'Alert acknowledged' : 'Alert resolved' }); reload() } catch (e: any) { toast.push({ tone: 'error', title: 'Action failed', detail: e.message }) }
  }
  return (
    <section className="card">
      <div className="card-head"><div><h2>Alerts</h2><p className="muted">Offline screens raise an alert after the configured delay. Sync failures raise one right away. Repeated incidents are deduplicated.</p></div><div className="row"><select className="input input-sm" value={state} onChange={(e) => setState(e.target.value)} aria-label="Alert state"><option value="open">Open</option><option value="ack">Acknowledged</option><option value="resolved">Resolved</option><option value="all">All</option></select><button className="btn btn-ghost btn-sm" onClick={reload}><RefreshCw size={15} /></button></div></div>
      {error ? <ErrorState message={error} onRetry={reload} /> : null}
      {loading && !data ? <Spinner /> : null}
      {data && data.alerts.length === 0 ? <EmptyState icon={<AlertTriangle size={26} />} title="No alerts in this view" /> : null}
      {data && data.alerts.length > 0 ? (
        <div className="table-wrap"><table className="table"><thead><tr><th>State</th><th>Severity</th><th>Screen</th><th>Message</th><th>First seen</th><th>Last seen</th><th className="right">Actions</th></tr></thead><tbody>
          {data.alerts.map((a: any) => (
            <tr key={a.id}><td><StatusPill tone={a.state === 'open' ? 'danger' : a.state === 'ack' ? 'warning' : 'success'}>{a.state}</StatusPill></td><td>{a.severity}</td><td>{a.screenId ? <Link to={`/screens/${a.screenId}`} className="link-btn strong">{a.screenName}</Link> : '—'}</td><td>{a.message}</td><td>{timeAgo(a.firstAt)}</td><td>{timeAgo(a.lastAt)}</td><td className="right"><div className="row-actions">{a.state === 'open' ? <button className="btn btn-ghost btn-sm" onClick={() => act(a.id, 'ack')}>Acknowledge</button> : null}{a.state !== 'resolved' ? <button className="btn btn-ghost btn-sm" onClick={() => act(a.id, 'resolve')}>Resolve</button> : null}</div></td></tr>
          ))}
        </tbody></table></div>
      ) : null}
    </section>
  )
}

function AuditReport() {
  const [action, setAction] = useState('')
  const { data, error, loading, reload } = useLoad<any>(() => api(`/audit${action ? `?action=${encodeURIComponent(action)}` : ''}`), [action])
  return (
    <section className="card">
      <div className="card-head"><div><h2>Audit log</h2><p className="muted">Append-only record of approvals, pricing, availability, publishing, device actions and access changes.</p></div><div className="row"><div className="search-box"><Search size={15} /><input placeholder="Filter: release, screen, approval, menu…" value={action} onChange={(e) => setAction(e.target.value)} aria-label="Filter audit log" /></div><ExportLink type="audit" /><button className="btn btn-ghost btn-sm" onClick={reload}><RefreshCw size={15} /></button></div></div>
      {error ? <ErrorState message={error} onRetry={reload} /> : null}
      {loading && !data ? <Spinner /> : null}
      {data && data.events.length === 0 ? <p className="muted">No audit events match.</p> : null}
      {data && data.events.length > 0 ? (
        <div className="table-wrap"><table className="table"><thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Summary</th></tr></thead><tbody>
          {data.events.map((e: any) => <tr key={e.id}><td>{fmtDateTime(e.createdAt)}</td><td>{e.actor} <small className="muted">({e.actorType})</small></td><td><code className="code-inline">{e.action}</code></td><td>{e.summary}</td></tr>)}
        </tbody></table></div>
      ) : null}
    </section>
  )
}
