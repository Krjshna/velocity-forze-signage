import React, { useState } from 'react'
import { Store, Plus, Pencil, Users, UserPlus, Copy, Trash2, Layers, ShieldCheck } from 'lucide-react'
import { api, fmtDateTime, timeAgo } from '../api'
import { useApp } from '../App'
import { useLoad, Modal, Field, ErrorState, Spinner, EmptyState, PageHeader, StatusPill, ConfirmDialog, useToast } from '../ui'

export function LocationsPage() {
  const { hasPerm, me } = useApp()
  const toast = useToast()
  const { data, error, loading, reload } = useLoad<any>(() => api('/locations'), [])
  const { data: screensData, reload: reloadScreens } = useLoad<any>(() => api('/screens'), [])
  const { data: groupsData, reload: reloadGroups } = useLoad<any>(() => api('/screen-groups'), [])
  const [locModal, setLocModal] = useState<any>(null)
  const [groupModal, setGroupModal] = useState(false)
  const [groupName, setGroupName] = useState('')
  const [groupLocation, setGroupLocation] = useState('')
  const [groupScreens, setGroupScreens] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const canManage = hasPerm('locations.manage'); const canGroup = hasPerm('devices.manage')
  const screens = screensData?.screens || []

  const saveLoc = async () => {
    if (!locModal.name?.trim()) return
    setBusy(true)
    try {
      if (locModal.id) await api(`/locations/${locModal.id}`, { method: 'PATCH', body: locModal })
      else await api('/locations', { body: locModal })
      toast.push({ tone: 'success', title: 'Outlet saved' }); setLocModal(null); reload()
    } catch (e: any) { toast.push({ tone: 'error', title: 'Could not save outlet', detail: e.message }) } finally { setBusy(false) }
  }
  const createGroup = async () => {
    if (!groupName.trim()) return
    setBusy(true)
    try { await api('/screen-groups', { body: { name: groupName.trim(), locationId: groupLocation || null, screenIds: groupScreens } }); toast.push({ tone: 'success', title: 'Screen group created' }); setGroupModal(false); setGroupName(''); setGroupScreens([]); reloadGroups() }
    catch (e: any) { toast.push({ tone: 'error', title: 'Could not create group', detail: e.message }) } finally { setBusy(false) }
  }
  const updateGroupMembers = async (group: any, screenIds: string[]) => {
    try { await api(`/screen-groups/${group.id}/members`, { body: { screenIds } }); toast.push({ tone: 'success', title: 'Group membership updated' }); reloadGroups() } catch (e: any) { toast.push({ tone: 'error', title: 'Update failed', detail: e.message }) }
  }

  return (
    <div className="stack-lg">
      <PageHeader title="Outlets & Screen Groups" subtitle="Outlets scope menus, schedules, screens and permissions. Groups are reusable sets of screens for targeting."
        actions={canManage ? <button className="btn btn-primary btn-sm" onClick={() => setLocModal({ name: '', address: '', timezone: me.org?.timezone || 'Asia/Kolkata', operationModel: 'Independent' })}><Plus size={15} /> Add outlet</button> : null} />
      {error ? <ErrorState message={error} onRetry={reload} /> : null}
      {loading && !data ? <Spinner /> : null}
      {data && data.locations.length === 0 ? <EmptyState icon={<Store size={28} />} title="No outlets yet" action={canManage ? <button className="btn btn-primary" onClick={() => setLocModal({ name: '', address: '', timezone: 'Asia/Kolkata', operationModel: 'Independent' })}>Add outlet</button> : undefined} /> : null}
      {data && data.locations.length > 0 ? (
        <div className="locations-grid">
          {data.locations.map((l: any) => (
            <div key={l.id} className="card loc-card">
              <div className="row between"><strong><Store size={16} /> {l.name}</strong><StatusPill tone="neutral">{l.operationModel}</StatusPill></div>
              <p className="muted small">{l.address || 'No address added'} · {l.timezone}</p>
              <div className="row between"><span className="muted small">{l.screenCount} screen(s)</span>{canManage ? <button className="btn btn-ghost btn-sm" onClick={() => setLocModal({ id: l.id, name: l.name, address: l.address, timezone: l.timezone, operationModel: l.operationModel })}><Pencil size={13} /> Edit</button> : null}</div>
            </div>
          ))}
        </div>
      ) : null}

      <section className="card">
        <div className="card-head"><div><h2>Screen groups</h2><p className="muted">Group screens logically (e.g. “Window TVs”, “Billing counter”). Membership is explicit; publishing always targets concrete screens.</p></div>{canGroup ? <button className="btn btn-secondary btn-sm" onClick={() => setGroupModal(true)}><Plus size={15} /> New group</button> : null}</div>
        {!groupsData?.groups?.length ? <p className="muted">No screen groups yet.</p> : (
          <div className="stack">
            {groupsData.groups.map((g: any) => (
              <div key={g.id} className="group-row">
                <div><strong><Layers size={15} /> {g.name}</strong><small className="muted">{g.screenIds.length} screen(s) · {g.locationId ? data?.locations.find((l: any) => l.id === g.locationId)?.name : 'All outlets'}</small></div>
                {canGroup ? (
                  <div className="row wrap">
                    {screens.map((s: any) => {
                      const inGroup = g.screenIds.includes(s.id)
                      return <button key={s.id} className={`chip ${inGroup ? 'active' : ''}`} onClick={() => updateGroupMembers(g, inGroup ? g.screenIds.filter((x: string) => x !== s.id) : [...g.screenIds, s.id])}>{inGroup ? '✓ ' : '+ '}{s.name}</button>
                    })}
                    <button className="icon-btn danger" title="Delete group" aria-label={`Delete group ${g.name}`} onClick={async () => { if (!confirm(`Delete group "${g.name}"? Screens are not affected.`)) return; await api(`/screen-groups/${g.id}`, { method: 'DELETE' }); reloadGroups() }}><Trash2 size={14} /></button>
                  </div>
                ) : <span className="muted small">{g.screenIds.map((id: string) => screens.find((s: any) => s.id === id)?.name || 'Removed screen').join(', ') || 'Empty'}</span>}
              </div>
            ))}
          </div>
        )}
      </section>

      {locModal ? (
        <Modal title={locModal.id ? 'Edit outlet' : 'Add outlet'} onClose={() => setLocModal(null)} footer={<><button className="btn btn-ghost" onClick={() => setLocModal(null)} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={saveLoc} disabled={busy || !locModal.name?.trim()}>{busy ? 'Saving…' : 'Save outlet'}</button></>}>
          <div className="stack">
            <Field label="Outlet name" required><input className="input" value={locModal.name} onChange={(e) => setLocModal({ ...locModal, name: e.target.value })} maxLength={160} autoFocus /></Field>
            <Field label="Address (optional)"><input className="input" value={locModal.address || ''} onChange={(e) => setLocModal({ ...locModal, address: e.target.value })} maxLength={300} /></Field>
            <div className="form-row-2">
              <Field label="Timezone"><select className="input" value={locModal.timezone} onChange={(e) => setLocModal({ ...locModal, timezone: e.target.value })}>{['Asia/Kolkata', 'Asia/Dubai', 'Europe/London', 'America/New_York', 'UTC'].map((t) => <option key={t}>{t}</option>)}</select></Field>
              <Field label="Operating model" hint="Represents the business relationship. Owner-defined policies decide central vs local authority."><select className="input" value={locModal.operationModel} onChange={(e) => setLocModal({ ...locModal, operationModel: e.target.value })}><option value="Independent">Independent</option><option value="COCO">COCO — company owned, company operated</option><option value="FOCO">FOCO — franchise owned, company operated</option><option value="FOFO">FOFO — franchise owned, franchise operated</option></select></Field>
            </div>
          </div>
        </Modal>
      ) : null}
      {groupModal ? (
        <Modal title="New screen group" onClose={() => setGroupModal(false)} footer={<><button className="btn btn-ghost" onClick={() => setGroupModal(false)}>Cancel</button><button className="btn btn-primary" onClick={createGroup} disabled={busy || !groupName.trim()}>Create group</button></>}>
          <div className="stack">
            <Field label="Group name" required><input className="input" value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="e.g. Window TVs" maxLength={80} autoFocus /></Field>
            <Field label="Outlet (optional scope)"><select className="input" value={groupLocation} onChange={(e) => setGroupLocation(e.target.value)}><option value="">All outlets</option>{(data?.locations || []).map((l: any) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
            <div><div className="field-label">Screens</div><div className="pick-list">{screens.map((s: any) => <label key={s.id} className="pick-row"><input type="checkbox" checked={groupScreens.includes(s.id)} onChange={() => setGroupScreens((cur) => cur.includes(s.id) ? cur.filter((x) => x !== s.id) : [...cur, s.id])} /><span className="pick-name"><strong>{s.name}</strong><small className="muted">{s.locationName}</small></span></label>)}{screens.length === 0 ? <p className="muted small">No screens yet.</p> : null}</div></div>
          </div>
        </Modal>
      ) : null}
      <button className="hidden-btn" onClick={reloadScreens} aria-hidden="true" tabIndex={-1} />
    </div>
  )
}

export function TeamPage() {
  const { me, hasPerm, refreshMe } = useApp()
  const toast = useToast()
  const { data, error, loading, reload } = useLoad<any>(() => api('/members'), [])
  const [inviteOpen, setInviteOpen] = useState(false)
  const [invite, setInvite] = useState({ email: '', role: 'designer', locationIds: [] as string[] })
  const [inviteResult, setInviteResult] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState<any>(null)
  const canManage = hasPerm('members.manage'); const isOwner = me.role === 'owner'

  const sendInvite = async () => {
    if (!invite.email.trim()) return
    setBusy(true)
    try {
      const r = await api('/members/invite', { body: { email: invite.email.trim(), role: invite.role, locationIds: invite.locationIds } })
      setInviteResult(r); reload()
    } catch (e: any) { toast.push({ tone: 'error', title: 'Invitation failed', detail: e.message }) } finally { setBusy(false) }
  }
  const updateMember = async (m: any, patch: any) => {
    try { await api(`/members/${m.id}`, { method: 'PATCH', body: patch }); toast.push({ tone: 'success', title: 'Member updated' }); if (m.userId === me.user.id) refreshMe(); reload() }
    catch (e: any) { toast.push({ tone: 'error', title: 'Update failed', detail: e.message }); reload() }
  }
  const removeMember = async () => {
    if (!confirmRemove) return
    setBusy(true)
    try { await api(`/members/${confirmRemove.id}`, { method: 'DELETE' }); toast.push({ tone: 'success', title: 'Member removed' }); setConfirmRemove(null); reload() } catch (e: any) { toast.push({ tone: 'error', title: 'Remove failed', detail: e.message }) } finally { setBusy(false) }
  }
  const toggleLoc = (id: string) => setInvite((cur) => ({ ...cur, locationIds: cur.locationIds.includes(id) ? cur.locationIds.filter((x) => x !== id) : [...cur.locationIds, id] }))
  const inviteUrl = inviteResult ? `${window.location.origin}${inviteResult.invitePath}` : ''

  return (
    <div className="stack-lg">
      <PageHeader title="Team & Permissions" subtitle="Preset roles decide what each person can do. Outlet scope limits where they can do it."
        actions={canManage ? <button className="btn btn-primary btn-sm" onClick={() => { setInvite({ email: '', role: 'designer', locationIds: [] }); setInviteResult(null); setInviteOpen(true) }}><UserPlus size={15} /> Invite member</button> : null} />
      {error ? <ErrorState message={error} onRetry={reload} /> : null}
      {loading && !data ? <Spinner /> : null}
      {data ? (
        <>
          <section className="card table-wrap">
            <table className="table">
              <thead><tr><th>Member</th><th>Role</th><th>Outlet scope</th><th>MFA</th><th>Status</th><th>Last sign-in</th><th className="right">Actions</th></tr></thead>
              <tbody>
                {data.members.map((m: any) => (
                  <tr key={m.id}>
                    <td><strong>{m.name}</strong>{m.userId === me.user.id ? <span className="tag">You</span> : null}<div className="muted small">{m.email}</div></td>
                    <td>
                      {canManage && m.role !== 'owner' ? <select className="input input-sm" value={m.role} aria-label={`Role for ${m.name}`} onChange={(e) => updateMember(m, { role: e.target.value })}>{data.roles.filter((r: any) => r.key !== 'owner').map((r: any) => <option key={r.key} value={r.key}>{r.label}</option>)}</select> : <span>{m.roleLabel}</span>}
                    </td>
                    <td>{m.role === 'owner' || !m.locationIds ? <span className="muted">All outlets</span> : m.locationIds.map((id: string) => <span key={id} className="tag">{me.locations.find((l: any) => l.id === id)?.name || 'Unknown'}</span>)}</td>
                    <td>{m.mfaEnabled ? <StatusPill tone="success">Enabled</StatusPill> : <StatusPill tone="neutral">Not set up</StatusPill>}</td>
                    <td><StatusPill tone={m.status === 'active' ? 'success' : 'neutral'}>{m.status}</StatusPill></td>
                    <td>{m.lastLogin ? timeAgo(m.lastLogin) : 'Never'}</td>
                    <td className="right"><div className="row-actions">
                      {canManage && m.userId !== me.user.id && m.role !== 'owner' ? <button className="btn btn-ghost btn-sm" onClick={() => updateMember(m, { status: m.status === 'active' ? 'disabled' : 'active' })}>{m.status === 'active' ? 'Disable' : 'Enable'}</button> : null}
                      {canManage && m.userId !== me.user.id && (isOwner || m.role !== 'owner') ? <button className="icon-btn danger" title="Remove member" aria-label={`Remove ${m.name}`} onClick={() => setConfirmRemove(m)}><Trash2 size={15} /></button> : null}
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          {data.invitations.length > 0 ? (
            <section className="card">
              <div className="card-head"><div><h2>Pending invitations</h2></div></div>
              <div className="table-wrap"><table className="table"><thead><tr><th>Email</th><th>Role</th><th>Scope</th><th>Expires</th></tr></thead><tbody>
                {data.invitations.map((i: any) => <tr key={i.id}><td>{i.email}</td><td>{i.roleLabel}</td><td>{i.locationIds ? i.locationIds.map((id: string) => me.locations.find((l: any) => l.id === id)?.name || '—').join(', ') : 'All outlets'}</td><td>{fmtDateTime(i.expiresAt)}</td></tr>)}
              </tbody></table></div>
            </section>
          ) : null}
          <section className="card">
            <div className="card-head"><div><h2>Roles and capabilities</h2><p className="muted">Server-enforced presets. Pricing and publishing always need the right permission, regardless of what the UI shows.</p></div><ShieldCheck size={18} /></div>
            <div className="role-grid">
              {data.roles.map((r: any) => (
                <div key={r.key} className="role-card"><strong>{r.label}</strong><p className="muted small">{r.description}</p><details><summary>{r.permissions.length} permissions</summary><code className="code-inline wrap">{r.permissions.join(', ')}</code></details></div>
              ))}
            </div>
          </section>
        </>
      ) : null}

      {inviteOpen ? (
        <Modal title="Invite a team member" onClose={() => setInviteOpen(false)} footer={inviteResult ? <button className="btn btn-primary" onClick={() => setInviteOpen(false)}>Done</button> : <><button className="btn btn-ghost" onClick={() => setInviteOpen(false)} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={sendInvite} disabled={busy || !invite.email.trim()}>{busy ? 'Creating…' : 'Create invitation'}</button></>}>
          {inviteResult ? (
            <div className="stack">
              <div className="banner banner-info"><Users size={16} /><div>{inviteResult.note}</div></div>
              <Field label="Invitation link (single use, valid 7 days)"><div className="copy-row"><input className="input" readOnly value={inviteUrl} onFocus={(e) => e.target.select()} /><button className="btn btn-secondary" onClick={() => { navigator.clipboard?.writeText(inviteUrl); toast.push({ tone: 'success', title: 'Link copied' }) }}><Copy size={15} /> Copy</button></div></Field>
              <p className="muted small">The invitee sets their own password on the acceptance page. Email delivery is not configured in this deployment, so send this link yourself.</p>
            </div>
          ) : (
            <div className="stack">
              <Field label="Email address" required><input className="input" type="email" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} placeholder="name@example.com" autoFocus /></Field>
              <Field label="Role"><select className="input" value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value })}>{(data?.roles || []).filter((r: any) => r.key !== 'owner').map((r: any) => <option key={r.key} value={r.key}>{r.label} — {r.description}</option>)}</select></Field>
              <div>
                <div className="field-label">Outlet scope</div>
                <div className="check-grid">
                  {me.locations.map((l: any) => <label key={l.id} className="check-chip"><input type="checkbox" checked={invite.locationIds.includes(l.id)} onChange={() => toggleLoc(l.id)} /> {l.name}</label>)}
                </div>
                <p className="muted small">{invite.locationIds.length === 0 ? 'No outlets selected = all outlets in the organisation.' : 'This member only sees and acts on the selected outlets.'}</p>
              </div>
            </div>
          )}
        </Modal>
      ) : null}
      {confirmRemove ? <ConfirmDialog title={`Remove ${confirmRemove.name}?`} danger confirmLabel="Remove member" busy={busy} onCancel={() => setConfirmRemove(null)} onConfirm={removeMember} message={<p>They lose access to this organisation immediately. Their account and audit history are kept. The organisation must keep at least one active owner.</p>} /> : null}
    </div>
  )
}
