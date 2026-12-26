import React, { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CheckSquare, RefreshCw, Check, X, Undo2, AlertTriangle, IndianRupee, ListVideo, CalendarDays, UtensilsCrossed } from 'lucide-react'
import { api, fmtDateTime, timeAgo } from '../api'
import { useApp } from '../App'
import { formatMoney } from '@shared/index.ts'
import { useLoad, Modal, Field, ErrorState, Spinner, EmptyState, PageHeader, StatusPill, Tabs, useToast } from '../ui'

const TYPE_META: Record<string, { label: string; icon: React.ReactNode }> = {
  price_change: { label: 'Price change', icon: <IndianRupee size={15} /> },
  playlist_publish: { label: 'Playlist publish', icon: <ListVideo size={15} /> },
  schedule_publish: { label: 'Schedule publish', icon: <CalendarDays size={15} /> },
  menu_publish: { label: 'Menu publish', icon: <UtensilsCrossed size={15} /> },
}
function statusTone(s: string) { return s === 'approved' ? 'success' : s === 'rejected' ? 'danger' : s === 'conflict' ? 'warning' : s === 'pending' ? 'info' : 'neutral' }

export default function ApprovalsPage() {
  const { hasPerm } = useApp()
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const [tab, setTab] = useState('pending')
  const { data, error, loading, reload } = useLoad<any>(() => api('/approvals'), [])
  const [focusId, setFocusId] = useState<string | null>(params.get('focus'))
  const [decision, setDecision] = useState<{ approval: any; mode: 'approve' | 'reject' } | null>(null)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { const t = setInterval(reload, 20000); return () => clearInterval(t) }, [reload])
  useEffect(() => { if (params.get('focus')) { setFocusId(params.get('focus')); params.delete('focus'); setParams(params, { replace: true }) } }, [params, setParams])

  const all = data?.approvals || []
  const shown = all.filter((a: any) => {
    if (tab === 'pending') return a.status === 'pending'
    if (tab === 'mine') return a.isMine
    if (tab === 'history') return ['approved', 'rejected', 'conflict', 'withdrawn'].includes(a.status)
    return true
  })
  const focused = all.find((a: any) => a.id === focusId) || all.find((a: any) => a.status === 'pending') || null
  const pendingCount = all.filter((a: any) => a.status === 'pending').length

  const submitDecision = async () => {
    if (!decision) return
    setBusy(true)
    try {
      if (decision.mode === 'approve') {
        await api(`/approvals/${decision.approval.id}/approve`, { body: { comment } })
        toast.push({ tone: 'success', title: 'Approved and published', detail: 'A release was compiled for the exact targets. Track delivery in Releases.' })
      } else {
        if (comment.trim().length < 3) { toast.push({ tone: 'error', title: 'Enter a rejection reason' }); setBusy(false); return }
        await api(`/approvals/${decision.approval.id}/reject`, { body: { reason: comment } })
        toast.push({ tone: 'success', title: 'Request rejected', detail: 'The requester was notified with your reason. Nothing was published.' })
      }
      setDecision(null); setComment(''); setFocusId(null); reload()
    } catch (e: any) {
      toast.push({ tone: 'error', title: 'Could not complete the decision', detail: e.message }); setDecision(null); reload()
    } finally { setBusy(false) }
  }
  const withdraw = async (a: any) => {
    try { await api(`/approvals/${a.id}/withdraw`, { body: {} }); toast.push({ tone: 'success', title: 'Request withdrawn' }); reload() } catch (e: any) { toast.push({ tone: 'error', title: 'Withdraw failed', detail: e.message }) }
  }

  return (
    <div className="stack-lg">
      <PageHeader title="Approvals" subtitle={hasPerm('content.approve') ? 'Review immutable proposed versions and publish them to the exact targets. Pending items never change live screens.' : 'Your submitted requests and their status. An owner or approver reviews them before anything is published.'}
        actions={<button className="btn btn-ghost btn-sm" onClick={reload}><RefreshCw size={15} /> Refresh</button>} />
      <Tabs active={tab} onChange={setTab} tabs={[
        { key: 'pending', label: <>Pending {pendingCount > 0 ? <span className="tab-count">{pendingCount}</span> : null}</> },
        { key: 'mine', label: 'My submitted' }, { key: 'history', label: 'Decided / history' }, { key: 'all', label: 'All' },
      ]} />
      {error ? <ErrorState message={error} onRetry={reload} /> : null}
      {loading && !data ? <Spinner /> : null}
      {data && shown.length === 0 ? <EmptyState icon={<CheckSquare size={28} />} title={tab === 'pending' ? 'Nothing waiting for approval' : 'No requests in this view'} text={hasPerm('content.approve') ? 'When a designer or manager submits content or a price proposal, it appears here.' : 'When you submit a price proposal, playlist or schedule, it appears here with its status.'} /> : null}
      {shown.length > 0 ? (
        <div className="approval-layout">
          <div className="approval-list">
            {shown.map((a: any) => (
              <button key={a.id} className={`card approval-item ${focused?.id === a.id ? 'active' : ''}`} onClick={() => setFocusId(a.id)}>
                <div className="row between"><span className="approval-type">{TYPE_META[a.type]?.icon} {TYPE_META[a.type]?.label || a.type}</span><StatusPill tone={statusTone(a.status)}>{a.status}</StatusPill></div>
                <strong>{a.title}</strong>
                <p className="muted small">{a.summary}</p>
                <small className="muted">By {a.requester} · {timeAgo(a.createdAt)}{a.decidedAt ? ` · decided ${timeAgo(a.decidedAt)}` : ''}</small>
              </button>
            ))}
          </div>
          {focused ? <ApprovalDetail approval={focused} onApprove={() => { setComment(''); setDecision({ approval: focused, mode: 'approve' }) }} onReject={() => { setComment(''); setDecision({ approval: focused, mode: 'reject' }) }} onWithdraw={() => withdraw(focused)} /> : null}
        </div>
      ) : null}

      {decision ? (
        <Modal title={decision.mode === 'approve' ? `Approve: ${decision.approval.title}` : `Reject: ${decision.approval.title}`} onClose={() => setDecision(null)}
          footer={<><button className="btn btn-ghost" onClick={() => setDecision(null)} disabled={busy}>Cancel</button><button className={`btn ${decision.mode === 'approve' ? 'btn-primary' : 'btn-danger'}`} onClick={submitDecision} disabled={busy}>{busy ? 'Working…' : decision.mode === 'approve' ? 'Approve and publish' : 'Reject request'}</button></>}>
          <div className="stack">
            {decision.mode === 'approve' ? (
              <p>Approval re-validates content, targets and permissions, then publishes exactly as previewed. If something changed since submission (a playlist was edited again, an item was archived), the request is marked <strong>conflict</strong> instead of overwriting live content.</p>
            ) : <p>The request is rejected and nothing is published. The requester sees your reason. Rejected drafts stay available for them to copy and resubmit.</p>}
            <Field label={decision.mode === 'approve' ? 'Comment to requester (optional)' : 'Reason for rejection'} required={decision.mode === 'reject'}>
              <textarea className="input" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={decision.mode === 'approve' ? 'Optional note' : 'e.g. Price is wrong for the weekend offer'} maxLength={1000} autoFocus />
            </Field>
            <div className="muted small">Targets: {decision.approval.targets.join(', ') || 'none listed'}</div>
          </div>
        </Modal>
      ) : null}
    </div>
  )
}

function ApprovalDetail({ approval, onApprove, onReject, onWithdraw }: { approval: any; onApprove: () => void; onReject: () => void; onWithdraw: () => void }) {
  const p = approval.payload || {}
  return (
    <section className="card approval-detail">
      <div className="card-head"><div><h2>{approval.title}</h2><p className="muted">{TYPE_META[approval.type]?.label} · requested by {approval.requester} · {fmtDateTime(approval.createdAt)}</p></div><StatusPill tone={statusTone(approval.status)}>{approval.status}</StatusPill></div>
      <p>{approval.summary}</p>
      <div className="approval-diff">
        {approval.type === 'price_change' ? (
          <>
            <div><small>Product</small><strong>{p.itemName || '—'}</strong></div>
            <div><small>Old effective price</small><strong>{p.oldPriceMinor != null ? formatMoney(p.oldPriceMinor, p.currency || 'INR') : '—'}</strong></div>
            <div><small>Proposed price</small><strong className="hl">{formatMoney(p.priceMinor, p.currency || 'INR')}</strong></div>
            <div><small>Outlet</small><strong>{p.locationName || 'All outlets (base)'}</strong></div>
            <div><small>Reason</small><strong>{p.reason || '—'}</strong></div>
          </>
        ) : approval.type === 'playlist_publish' ? (
          <>
            <div><small>Playlist</small><strong>{p.playlistName}</strong></div>
            <div><small>Version</small><strong>v{p.versionNo}</strong></div>
            <div><small>Items</small><strong>{p.entryCount}</strong></div>
            <div><small>Make default</small><strong>{p.makeDefault === false ? 'No' : 'Yes'}</strong></div>
          </>
        ) : approval.type === 'schedule_publish' ? (
          <>
            <div><small>Repeat</small><strong>{p.recurrence}</strong></div>
            <div><small>Window</small><strong>{p.startTime}–{p.endTime} · {p.timezone}</strong></div>
            <div><small>Dates</small><strong>{p.startDate}{p.endDate ? ` → ${p.endDate}` : ' onward'}</strong></div>
            <div><small>Priority</small><strong>{p.priority}</strong></div>
          </>
        ) : null}
      </div>
      <div>
        <div className="field-label">Targets ({approval.targets.length})</div>
        <div className="tag-row">{approval.targets.length ? approval.targets.map((t: string, i: number) => <span key={i} className="tag">{t}</span>) : <span className="muted">No screens listed</span>}</div>
      </div>
      {approval.reason ? <div className={`banner ${approval.status === 'rejected' || approval.status === 'conflict' ? 'banner-warn' : 'banner-info'}`}><AlertTriangle size={15} /><div><strong>{approval.status === 'rejected' ? 'Rejection reason' : approval.status === 'conflict' ? 'Conflict' : 'Decision note'}:</strong> {approval.reason}</div></div> : null}
      {approval.status === 'pending' ? (
        <div className="row">
          {approval.canDecide ? <><button className="btn btn-primary" onClick={onApprove}><Check size={16} /> Approve &amp; publish</button><button className="btn btn-danger-ghost" onClick={onReject}><X size={16} /> Reject</button></> : null}
          {approval.canWithdraw ? <button className="btn btn-ghost" onClick={onWithdraw}><Undo2 size={15} /> Withdraw request</button> : null}
          {!approval.canDecide && !approval.canWithdraw ? <p className="muted">Waiting for an owner or approver. Nothing changes on screens while pending.</p> : null}
        </div>
      ) : null}
      {approval.status === 'rejected' || approval.status === 'conflict' ? <p className="muted small">To try again: open the playlist, design, menu or price control, review the change (if conflicted, refresh to the latest version), and submit a new request. The rejected version stays in this history.</p> : null}
    </section>
  )
}
