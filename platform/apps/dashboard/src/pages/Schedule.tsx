import React, { useMemo, useState } from 'react'
import { Plus, CalendarDays, Pencil, Trash2, RefreshCw, AlertTriangle, Clock, Monitor } from 'lucide-react'
import { api, dateKeyLocal, fmtDateTime, timeAgo } from '../api'
import { useApp } from '../App'
import { useLoad, Modal, Field, ErrorState, Spinner, EmptyState, PageHeader, StatusPill, ConfirmDialog, useToast } from '../ui'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]
const HOUR_PX = 26

function localDateKeyToUtc(dk: string) { const [y, m, d] = dk.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)) }
function addDays(dk: string, n: number) { const d = localDateKeyToUtc(dk); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

function emptyRule(orgTz: string): any {
  const today = dateKeyLocal()
  return {
    id: undefined, name: '', timezone: orgTz || 'Asia/Kolkata', startDate: today, endDate: '', weekdays: [1, 2, 3, 4, 5],
    startTime: '11:00', endTime: '15:00', recurrence: 'weekly', intervalDays: 2, anchorDate: today, priority: 20,
    playlistIds: [] as string[], targetScreenIds: [] as string[],
  }
}

export default function SchedulePage() {
  const { me, locationId, hasPerm } = useApp()
  const toast = useToast()
  const { data, error, loading, reload } = useLoad<any>(() => api('/schedules'), [])
  const { data: screensData } = useLoad<any>(() => api('/screens'), [])
  const { data: playlistsData } = useLoad<any>(() => api('/playlists'), [])
  const [rule, setRule] = useState<any>(null)
  const [confirmDelete, setConfirmDelete] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const canEdit = hasPerm('schedules.edit')
  const screens = (screensData?.screens || []).filter((s: any) => locationId === 'all' || s.locationId === locationId)
  const schedules = data?.schedules || []
  const approvedPlaylists = (playlistsData?.playlists || []).filter((p: any) => p.latestApprovedVersionId)

  const removeSchedule = async () => {
    if (!confirmDelete) return
    setBusy(true)
    try { const r = await api(`/schedules/${confirmDelete.id}`, { method: 'DELETE' }); toast.push({ tone: 'success', title: 'Schedule removed', detail: r.releaseId ? 'Affected screens will get a new release without this rule.' : undefined }); setConfirmDelete(null); reload() }
    catch (e: any) { toast.push({ tone: 'error', title: 'Could not remove schedule', detail: e.message }) } finally { setBusy(false) }
  }

  return (
    <div className="stack-lg">
      <PageHeader title="Schedule" subtitle={`Recurring rules compiled into each screen’s release and evaluated on the device using the rule’s timezone (${me.org?.timezone}). Default playlists fill the gaps.`}
        actions={<><button className="btn btn-ghost btn-sm" onClick={reload}><RefreshCw size={15} /> Refresh</button>{canEdit ? <button className="btn btn-primary btn-sm" onClick={() => setRule(emptyRule(me.org?.timezone))}><Plus size={15} /> New schedule rule</button> : null}</>} />
      {error ? <ErrorState message={error} onRetry={reload} /> : null}
      {loading && !data ? <Spinner /> : null}

      <section className="card calendar-card">
        <div className="card-head"><div><h2>Week view</h2><p className="muted">Weekly, daily and interval rules plotted by local start and end time. Cross-midnight windows wrap over the top of the next day.</p></div></div>
        {schedules.length === 0 ? <EmptyState icon={<CalendarDays size={28} />} title="No schedule rules yet" text="Screens play their default playlist all day until you add a schedule rule such as a breakfast or lunch window." action={canEdit ? <button className="btn btn-primary" onClick={() => setRule(emptyRule(me.org?.timezone))}><Plus size={16} /> Create schedule rule</button> : undefined} /> : (
          <div className="week-grid-wrap">
            <div className="week-grid">
              <div className="week-hours">{Array.from({ length: 24 }, (_, h) => <div key={h} className="week-hour">{String(h).padStart(2, '0')}:00</div>)}</div>
              {DAY_ORDER.map((day) => {
                const dayRules = schedules.filter((s: any) => (s.recurrence === 'weekly' && s.weekdays.includes(day)) || s.recurrence === 'daily')
                return (
                  <div key={day} className="week-col">
                    <div className="week-col-head">{DAYS[day]}</div>
                    <div className="week-col-body" style={{ height: 24 * HOUR_PX }}>
                      {dayRules.map((s: any, idx: number) => {
                        const [sh, sm] = s.startTime.split(':').map(Number); const [eh, em] = s.endTime.split(':').map(Number)
                        const start = sh * 60 + sm; let end = eh * 60 + em; if (end <= start) end = 24 * 60
                        const top = (start / 60) * HOUR_PX, height = Math.max(18, ((end - start) / 60) * HOUR_PX - 2)
                        const colors = ['blk-blue', 'blk-green', 'blk-amber', 'blk-violet']
                        return (
                          <button key={s.id} className={`week-block ${colors[idx % colors.length]}`} style={{ top, height }} onClick={() => canEdit && setRule({ ...s, endDate: s.endDate || '', anchorDate: s.anchorDate || s.startDate })} title={`${s.name} · ${s.startTime}–${s.endTime}`}>
                            <strong>{s.name}</strong><span>{s.startTime}–{s.endTime}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}
        <p className="muted small">Rules using “every N days” or “one-time” recurrence are not plotted in the weekly grid; see the rule list below.</p>
      </section>

      {schedules.length > 0 ? (
        <section className="card">
          <div className="card-head"><div><h2>All rules</h2><p className="muted">Higher priority wins when rules overlap on the same screen.</p></div></div>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Rule</th><th>When</th><th>Playlists</th><th>Targets</th><th>Priority</th><th>Updated</th><th className="right">Actions</th></tr></thead>
              <tbody>
                {schedules.map((s: any) => (
                  <tr key={s.id}>
                    <td><strong>{s.name}</strong><div className="muted small">{s.timezone}</div></td>
                    <td>
                      {s.recurrence === 'weekly' ? s.weekdays.map((d: number) => DAYS[d]).join(', ') : s.recurrence === 'daily' ? 'Every day' : s.recurrence === 'interval' ? `Every ${s.intervalDays} day(s) from ${s.anchorDate || s.startDate}` : `Once on ${s.anchorDate || s.startDate}`}
                      <div className="muted small">{s.startTime}–{s.endTime} · from {s.startDate}{s.endDate ? ` to ${s.endDate}` : ''}</div>
                    </td>
                    <td>{s.playlists.map((p: any) => <span key={p.id} className="tag">{p.name}</span>)}</td>
                    <td>{s.targets.length ? s.targets.map((t: any) => <span key={t.id} className="tag"><Monitor size={11} /> {t.name}</span>) : <span className="muted">No active targets</span>}</td>
                    <td>{s.priority}</td>
                    <td>{timeAgo(s.updatedAt)}</td>
                    <td className="right"><div className="row-actions">
                      {canEdit ? <button className="icon-btn" title="Edit rule" aria-label={`Edit ${s.name}`} onClick={() => setRule({ ...s, endDate: s.endDate || '', anchorDate: s.anchorDate || s.startDate })}><Pencil size={15} /></button> : null}
                      {canEdit ? <button className="icon-btn" title="Remove rule" aria-label={`Remove ${s.name}`} onClick={() => setConfirmDelete(s)}><Trash2 size={15} /></button> : null}
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {rule ? <RuleModal rule={rule} onChange={setRule} screens={screens} playlists={approvedPlaylists} onClose={() => setRule(null)} onSaved={() => { setRule(null); reload() }} /> : null}
      {confirmDelete ? <ConfirmDialog title={`Remove “${confirmDelete.name}” from schedules?`} danger confirmLabel="Remove rule" busy={busy} onCancel={() => setConfirmDelete(null)} onConfirm={removeSchedule}
        message={<p>The rule stops applying. Screens that use it receive a new release where their default playlist fills those time slots. Historical releases and audit records are kept.</p>} /> : null}
    </div>
  )
}

function RuleModal({ rule, onChange, screens, playlists, onClose, onSaved }: { rule: any; onChange: (r: any) => void; screens: any[]; playlists: any[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast()
  const { me } = useApp()
  const [preview, setPreview] = useState<any>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmCombine, setConfirmCombine] = useState(false)
  const set = (patch: any) => { onChange({ ...rule, ...patch }); setPreview(null) }
  const toggleArr = (key: 'weekdays' | 'playlistIds' | 'targetScreenIds', value: any) => {
    const cur: any[] = rule[key] || []
    set({ [key]: cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value] })
  }
  const payload = () => ({
    id: rule.id, name: rule.name, timezone: rule.timezone, startDate: rule.startDate, endDate: rule.endDate || null, weekdays: rule.weekdays,
    startTime: rule.startTime, endTime: rule.endTime, recurrence: rule.recurrence, intervalDays: rule.recurrence === 'interval' ? Number(rule.intervalDays) : null,
    anchorDate: (rule.recurrence === 'interval' || rule.recurrence === 'once') ? rule.anchorDate : null, priority: Number(rule.priority) || 10,
    playlistIds: rule.playlistIds, targetScreenIds: rule.targetScreenIds,
  })
  const validate = async () => {
    setError('')
    try { const r = await api('/schedules/validate', { body: payload() }); setPreview(r) } catch (e: any) { setError(e.message); setPreview(null) }
  }
  const save = async () => {
    setError('')
    if (preview?.conflicts?.length && !confirmCombine) { setConfirmCombine(true); return }
    setBusy(true)
    try {
      const body = payload()
      const r = rule.id ? await api(`/schedules/${rule.id}`, { method: 'PUT', body }) : await api('/schedules', { body })
      toast.push({ tone: r.status === 'published' ? 'success' : 'info', title: r.status === 'published' ? 'Schedule published' : 'Submitted for approval', detail: r.note })
      onSaved()
    } catch (e: any) { setError(e.message) } finally { setBusy(false); setConfirmCombine(false) }
  }
  const tzOptions = useMemo(() => [...new Set([me.org?.timezone || 'Asia/Kolkata', 'Asia/Kolkata', 'Asia/Dubai', 'Europe/London', 'America/New_York', 'UTC'])], [me])

  return (
    <Modal title={rule.id ? `Edit schedule: ${rule.name}` : 'New schedule rule'} onClose={onClose} wide footer={<>
      <button className="btn btn-ghost" onClick={validate} disabled={busy}>Validate & preview</button>
      <span className="flex-1" />
      <button className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
      <button className="btn btn-primary" onClick={save} disabled={busy || !rule.name.trim() || rule.playlistIds.length === 0 || rule.targetScreenIds.length === 0}>{busy ? 'Saving…' : 'Save rule'}</button>
    </>}>
      <div className="stack">
        {error ? <div className="form-error" role="alert">{error}</div> : null}
        <div className="form-row-3">
          <Field label="Rule name" required><input className="input" value={rule.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Lunch menu window" autoFocus maxLength={160} /></Field>
          <Field label="Start time" required><input className="input" type="time" value={rule.startTime} onChange={(e) => set({ startTime: e.target.value })} /></Field>
          <Field label="End time" required hint="End before start means the window crosses midnight."><input className="input" type="time" value={rule.endTime} onChange={(e) => set({ endTime: e.target.value })} /></Field>
        </div>
        <div className="form-row-3">
          <Field label="Repeat"><select className="input" value={rule.recurrence} onChange={(e) => set({ recurrence: e.target.value })}><option value="weekly">Selected weekdays</option><option value="daily">Every day</option><option value="interval">Every N days</option><option value="once">One time only</option></select></Field>
          <Field label="Start date" required><input className="input" type="date" value={rule.startDate} onChange={(e) => set({ startDate: e.target.value })} /></Field>
          <Field label="End date (optional)"><input className="input" type="date" value={rule.endDate || ''} min={rule.startDate} onChange={(e) => set({ endDate: e.target.value })} /></Field>
        </div>
        {rule.recurrence === 'weekly' ? (
          <div><div className="field-label">Days</div><div className="check-grid">{DAY_ORDER.map((d) => <label key={d} className="check-chip"><input type="checkbox" checked={rule.weekdays.includes(d)} onChange={() => toggleArr('weekdays', d)} /> {DAYS[d]}</label>)}</div></div>
        ) : null}
        {rule.recurrence === 'interval' ? (
          <div className="form-row-3">
            <Field label="Every N days"><input className="input" type="number" min={1} max={60} value={rule.intervalDays} onChange={(e) => set({ intervalDays: e.target.value })} /></Field>
            <Field label="Anchor date" hint="Pattern starts from this date."><input className="input" type="date" value={rule.anchorDate || rule.startDate} onChange={(e) => set({ anchorDate: e.target.value })} /></Field>
          </div>
        ) : null}
        {rule.recurrence === 'once' ? <Field label="Run on date"><input className="input" type="date" value={rule.anchorDate || rule.startDate} onChange={(e) => set({ anchorDate: e.target.value })} /></Field> : null}
        <div className="form-row-3">
          <Field label="Timezone" hint="Rules are evaluated in this timezone, not the browser’s."><select className="input" value={rule.timezone} onChange={(e) => set({ timezone: e.target.value })}>{tzOptions.map((t) => <option key={t}>{t}</option>)}</select></Field>
          <Field label="Priority (0–100)" hint="Higher wins when windows overlap."><input className="input" type="number" min={0} max={100} value={rule.priority} onChange={(e) => set({ priority: e.target.value })} /></Field>
        </div>

        <div className="form-row-2">
          <div>
            <div className="field-label">Playlists in order ({rule.playlistIds.length})</div>
            {playlists.length === 0 ? <p className="muted small">No published playlists yet. Publish a playlist first so it can be scheduled.</p> : (
              <div className="pick-list">{playlists.map((p: any) => {
                const order = rule.playlistIds.indexOf(p.id)
                return <label key={p.id} className="pick-row"><input type="checkbox" checked={order >= 0} onChange={() => toggleArr('playlistIds', p.id)} /><span className="pick-name"><strong>{p.name}</strong><small className="muted">v{p.approvedVersionNo} · {p.entryCount} item(s)</small></span>{order >= 0 ? <span className="order-badge">{order + 1}</span> : null}</label>
              })}</div>
            )}
            <p className="muted small">Multiple playlists play one after another in the order selected. Lower-index selection order applies.</p>
          </div>
          <div>
            <div className="field-label">Target screens ({rule.targetScreenIds.length})</div>
            {screens.length === 0 ? <p className="muted small">No screens in scope. Pair a screen first.</p> : (
              <div className="pick-list">{screens.map((s: any) => (
                <label key={s.id} className="pick-row"><input type="checkbox" checked={rule.targetScreenIds.includes(s.id)} onChange={() => toggleArr('targetScreenIds', s.id)} /><span className="pick-name"><strong>{s.name}</strong><small className="muted">{s.locationName} · {s.status.label}</small></span></label>
              ))}</div>
            )}
          </div>
        </div>

        {preview ? (
          <div className="preview-panel">
            <strong><Clock size={14} /> Next occurrences ({rule.timezone})</strong>
            {preview.occurrences.length === 0 ? <p className="muted small">No occurrences in the next year with these dates.</p> : <ul className="plain-list">{preview.occurrences.map((o: any, i: number) => <li key={i}>{o.dateKey} · {o.startTime}–{o.endTime} {o.endTime <= o.startTime ? '(next day)' : ''}</li>)}</ul>}
            {preview.conflicts?.length ? <div className="banner banner-warn"><AlertTriangle size={15} /><div>{preview.conflicts.map((c: string, i: number) => <div key={i}>{c}</div>)}</div></div> : <p className="muted small">No overlapping rules on shared screens.</p>}
          </div>
        ) : null}
        {confirmCombine ? (
          <div className="banner banner-warn"><AlertTriangle size={16} /><div><strong>Overlaps detected.</strong> Saving keeps both rules; on shared screens the higher priority rule wins while its window is active. Choose “Save rule” again to confirm, or cancel and adjust times/priority. <button className="btn btn-primary btn-sm" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save anyway'}</button></div></div>
        ) : null}
      </div>
    </Modal>
  )
}
