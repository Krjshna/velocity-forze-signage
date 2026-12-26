import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Rocket, RefreshCw, RotateCcw, Download, AlertTriangle, CheckCircle2, Clock, Monitor } from 'lucide-react'
import { api, fmtBytes, fmtDateTime, timeAgo } from '../api'
import { useApp } from '../App'
import { useLoad, Modal, ErrorState, Spinner, EmptyState, PageHeader, StatusPill, ConfirmDialog, useToast } from '../ui'

const SOURCE_LABEL: Record<string, string> = {
  playlist_publish: 'Playlist publish', schedule_publish: 'Schedule publish', schedule_removed: 'Schedule removed', availability: 'Availability change',
  availability_restore: 'Timed availability ended', price: 'Price change', menu_edit: 'Menu item edit', menu_publish: 'Menu publish',
  screen_config: 'Screen settings', rollback: 'Rollback',
}

function statusTone(s: string) { return s === 'applied' || s === 'published' ? 'success' : s === 'failed' || s === 'attention' ? 'danger' : s === 'superseded' || s === 'expired' ? 'neutral' : 'info' }

export default function ReleasesPage() {
  const { hasPerm } = useApp()
  const toast = useToast()
  const { data, error, loading, reload } = useLoad<any>(() => api('/releases'), [])
  const [openId, setOpenId] = useState<string | null>(null)
  const [confirmRollback, setConfirmRollback] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { const t = setInterval(reload, 10000); return () => clearInterval(t) }, [reload])

  const retry = async (id: string) => {
    try { const r = await api(`/releases/${id}/retry`, { body: {} }); toast.push({ tone: r.queued ? 'success' : 'info', title: r.queued ? `Sync requested for ${r.queued} screen(s)` : 'Nothing to retry', detail: r.queued ? 'A sync command is queued for each pending or failed target.' : 'All targets in this release are already applied or no longer current.' }); reload(); if (openId === id) setOpenId(id + '') } catch (e: any) { toast.push({ tone: 'error', title: 'Retry failed', detail: e.message }) }
  }
  const rollback = async () => {
    if (!confirmRollback) return
    setBusy(true)
    try { const r = await api(`/releases/${confirmRollback.id}/rollback`, { body: {} }); toast.push({ tone: 'success', title: `Rollback created release v${r.versionNo}`, detail: `Targets: ${r.targetCount}. It rolls forward as a new release; history is preserved.` }); setConfirmRollback(null); reload() }
    catch (e: any) { toast.push({ tone: 'error', title: 'Rollback failed', detail: e.message }); setConfirmRollback(null) } finally { setBusy(false) }
  }

  return (
    <div className="stack-lg">
      <PageHeader title="Publish & Releases" subtitle="Every publish creates an immutable release with a compiled manifest per screen. Delivery is tracked from queued → manifest delivered → verified → applied."
        actions={<><a className="btn btn-ghost btn-sm" href="/api/v1/reports/export?type=delivery" target="_blank" rel="noreferrer"><Download size={15} /> Export delivery CSV</a><button className="btn btn-ghost btn-sm" onClick={reload}><RefreshCw size={15} /> Refresh</button></>} />
      {error ? <ErrorState message={error} onRetry={reload} /> : null}
      {loading && !data ? <Spinner /> : null}
      {data && data.releases.length === 0 ? <EmptyState icon={<Rocket size={28} />} title="No releases yet" text="Publish a playlist, a schedule or a menu change. Each action compiles immutable manifests and queues downloads on the chosen screens." action={<Link to="/playlists" className="btn btn-primary">Go to playlists</Link>} /> : null}
      {data && data.releases.length > 0 ? (
        <div className="card table-wrap">
          <table className="table">
            <thead><tr><th>Release</th><th>Source</th><th>Published by</th><th>Targets</th><th>Applied</th><th>Pending / failed</th><th>Created</th><th className="right">Actions</th></tr></thead>
            <tbody>
              {data.releases.map((r: any) => (
                <tr key={r.id}>
                  <td><button className="link-btn strong" onClick={() => setOpenId(r.id)}>v{r.versionNo}</button>{r.rollbackOf ? <div className="muted small">rollback</div> : null}</td>
                  <td>{SOURCE_LABEL[r.source] || r.source.replace(/_/g, ' ')}</td>
                  <td>{r.actor}</td>
                  <td>{r.targetCount}</td>
                  <td><strong>{r.applied}</strong>/{r.targetCount}</td>
                  <td>{r.pending + r.failed > 0 ? <StatusPill tone={r.failed > 0 ? 'danger' : 'info'}>{r.pending} pending{r.failed ? `, ${r.failed} failed` : ''}</StatusPill> : <StatusPill tone="success">Complete</StatusPill>}</td>
                  <td>{timeAgo(r.createdAt)}</td>
                  <td className="right"><div className="row-actions">
                    <button className="btn btn-ghost btn-sm" onClick={() => setOpenId(r.id)}>Details</button>
                    {hasPerm('releases.publish') || hasPerm('devices.command') ? <button className="btn btn-ghost btn-sm" onClick={() => retry(r.id)} title="Queue a sync for pending or failed targets"><RefreshCw size={13} /> Retry</button> : null}
                    {hasPerm('releases.rollback') ? <button className="btn btn-ghost btn-sm" onClick={() => setConfirmRollback(r)} title="Roll back screens to this release’s content as a new release"><RotateCcw size={13} /> Roll back</button> : null}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="muted small">“Applied” means the player verified the local files, atomically activated the release and reported it back. A published release without an applied status is desired content, not proof of playback. Targets are marked superseded when a newer release replaces them.</p>
      {openId ? <ReleaseDetail id={openId} onClose={() => setOpenId(null)} onRetry={retry} /> : null}
      {confirmRollback ? <ConfirmDialog title={`Roll back to the content of v${confirmRollback.versionNo}?`} confirmLabel="Create rollback release" busy={busy} onCancel={() => setConfirmRollback(null)} onConfirm={rollback}
        message={<><p>A new release is created from the saved manifests of v{confirmRollback.versionNo}. Its assets must still exist and its targets must still be active screens; otherwise the rollback is refused with a reason.</p><p className="muted">Future schedule rules are re-evaluated when screens receive content. History is monotonic: nothing is edited in place.</p></>} /> : null}
    </div>
  )
}

function ReleaseDetail({ id, onClose, onRetry }: { id: string; onClose: () => void; onRetry: (id: string) => void }) {
  const { data, error, loading, reload } = useLoad<any>(() => api(`/releases/${id}`), [id])
  useEffect(() => { const t = setInterval(reload, 6000); return () => clearInterval(t) }, [reload])
  const r = data?.release
  return (
    <Modal title={r ? `Release v${r.versionNo}` : 'Release'} onClose={onClose} wide footer={<>
      <button className="btn btn-ghost btn-sm" onClick={() => onRetry(id)}><RefreshCw size={14} /> Queue sync for pending/failed</button>
      <button className="btn btn-primary btn-sm" onClick={onClose}>Close</button>
    </>}>
      {loading && !data ? <Spinner /> : error ? <ErrorState message={error} onRetry={reload} /> : data ? (
        <div className="stack">
          <div className="release-meta">
            <div><small>Source</small><strong>{SOURCE_LABEL[r.source] || r.source.replace(/_/g, ' ')}</strong></div>
            <div><small>Published by</small><strong>{r.actor}</strong></div>
            <div><small>Created</small><strong>{fmtDateTime(r.createdAt)}</strong></div>
            <div><small>Targets</small><strong>{data.targets.length} screen(s)</strong></div>
          </div>
          {data.targets.length === 0 ? <p className="muted">No targets were recorded for this release.</p> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Screen</th><th>Gen</th><th>Status</th><th>Manifest</th><th>Times</th><th>Error</th></tr></thead>
                <tbody>
                  {data.targets.map((t: any) => (
                    <tr key={t.id}>
                      <td><Link to={`/screens/${t.screenId}`} className="link-btn strong" onClick={onClose}>{t.screenName}</Link>{t.isCurrent ? <div className="muted small">current desired</div> : <div className="muted small">superseded by newer release</div>}</td>
                      <td>{t.generation}</td>
                      <td><StatusPill tone={statusTone(t.status)}>{t.status}</StatusPill></td>
                      <td className="small">{t.summary.defaultPlaylist ? `Playlist: ${t.summary.defaultPlaylist} (${t.summary.defaultPlaylist && t.summary.scheduleCount ? '' : ''}${t.summary.assetCount} assets, ${fmtBytes(t.summary.totalAssetBytes)})` : `${t.summary.scheduleCount} schedule(s), ${t.summary.assetCount} asset(s)`}<div className="muted mono-small" title={t.summary.manifestHash}>{String(t.summary.manifestHash).slice(0, 16)}…</div></td>
                      <td className="small">Delivered {t.deliveredAt ? timeAgo(t.deliveredAt) : '—'}<br />Verified {t.verifiedAt ? timeAgo(t.verifiedAt) : '—'}<br />Applied {t.appliedAt ? timeAgo(t.appliedAt) : '—'}<br /><span className="muted">Last seen {timeAgo(t.lastSeenAt)}</span></td>
                      <td className="small">{t.error ? <span className="error-text"><AlertTriangle size={12} /> {t.error}</span> : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted small"><CheckCircle2 size={12} /> Status meanings: <strong>pending</strong> = manifest compiled, not yet fetched; <strong>delivered</strong> = player fetched manifest; <strong>verified</strong> = files checksum-verified and staged; <strong>applied</strong> = activated and acknowledged; <strong>superseded</strong> = replaced by a newer desired release. <Clock size={12} /> Updates every 6 seconds. <Monitor size={12} /> A target that was offline keeps its old content until it reconnects.</p>
        </div>
      ) : null}
    </Modal>
  )
}
