import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ShieldCheck, Save, KeyRound, Copy, ExternalLink, LifeBuoy, MonitorSmartphone, AlertTriangle, CheckCircle2, ChevronRight } from 'lucide-react'
import { api, fmtBytes, fmtDateTime } from '../api'
import { useApp } from '../App'
import { useLoad, Field, ErrorState, Spinner, PageHeader, StatusPill, useToast } from '../ui'

export function SettingsPage() {
  const { me, hasPerm, refreshMe } = useApp()
  const toast = useToast()
  const { data, error, loading, reload } = useLoad<any>(() => api('/me'), [])
  const [org, setOrg] = useState<any>(null)
  const [saving, setSaving] = useState(false)
  const settings = data?.settings || {}
  useEffect(() => {
    if (data && !org) {
      setOrg({
        name: data.org.name, currency: data.org.currency, timezone: data.org.timezone,
        offlineThresholdSeconds: data.settings.offlineThresholdSeconds ?? 90,
        offlineAlertMinutes: data.settings.offlineAlertMinutes ?? 3,
        mediaQuotaGb: Math.round(((data.settings.mediaQuotaBytes ?? 5 * 1024 * 1024 * 1024) / 1073741824) * 10) / 10,
        allowStaffAvailability: data.settings.allowStaffAvailability !== false,
      })
    }
  }, [data, org])
  const save = async () => {
    setSaving(true)
    try {
      await api('/org', { method: 'PATCH', body: { name: org.name, currency: org.currency, timezone: org.timezone, settings: { offlineThresholdSeconds: Number(org.offlineThresholdSeconds), offlineAlertMinutes: Number(org.offlineAlertMinutes), mediaQuotaBytes: Math.round(Number(org.mediaQuotaGb) * 1073741824), allowStaffAvailability: !!org.allowStaffAvailability } } })
      toast.push({ tone: 'success', title: 'Settings saved' }); reload(); refreshMe()
    } catch (e: any) { toast.push({ tone: 'error', title: 'Save failed', detail: e.message }) } finally { setSaving(false) }
  }
  if (loading && !data) return <Spinner />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data || !org) return null
  const canManage = hasPerm('org.update')

  return (
    <div className="stack-lg">
      <PageHeader title="Settings" subtitle="Organisation profile, player thresholds, storage quota and your account security." />
      <div className="detail-grid">
        <section className="card">
          <div className="card-head"><div><h2>Organisation</h2><p className="muted">Defaults apply to new menus, schedules and reports.</p></div></div>
          <div className="stack">
            <Field label="Business name"><input className="input" value={org.name} onChange={(e) => setOrg({ ...org, name: e.target.value })} disabled={!canManage} maxLength={160} /></Field>
            <div className="form-row-2">
              <Field label="Default currency"><select className="input" value={org.currency} onChange={(e) => setOrg({ ...org, currency: e.target.value })} disabled={!canManage}><option value="INR">INR ₹</option><option value="USD">USD $</option><option value="AED">AED</option><option value="GBP">GBP £</option></select></Field>
              <Field label="Default timezone"><select className="input" value={org.timezone} onChange={(e) => setOrg({ ...org, timezone: e.target.value })} disabled={!canManage}>{[...new Set([org.timezone, 'Asia/Kolkata', 'Asia/Dubai', 'Europe/London', 'America/New_York', 'UTC'])].map((t) => <option key={t}>{t}</option>)}</select></Field>
            </div>
            <Field label="Online threshold (seconds)" hint="A screen counts as online when its last heartbeat is newer than this."><input className="input" type="number" min={20} max={3600} value={org.offlineThresholdSeconds} onChange={(e) => setOrg({ ...org, offlineThresholdSeconds: e.target.value })} disabled={!canManage} /></Field>
            <Field label="Offline alert after (minutes)" hint="The worker opens an alert after this many minutes without a heartbeat."><input className="input" type="number" min={1} max={1440} value={org.offlineAlertMinutes} onChange={(e) => setOrg({ ...org, offlineAlertMinutes: e.target.value })} disabled={!canManage} /></Field>
            <Field label="Media storage quota (GB)" hint="Uploads are refused above this quota. This is a configurable limit, not a pricing plan."><input className="input" type="number" min={0.1} step={0.1} value={org.mediaQuotaGb} onChange={(e) => setOrg({ ...org, mediaQuotaGb: e.target.value })} disabled={!canManage} /></Field>
            <label className="check-line"><input type="checkbox" checked={org.allowStaffAvailability} onChange={(e) => setOrg({ ...org, allowStaffAvailability: e.target.checked })} disabled={!canManage} /> Allow authorised outlet staff and menu editors to toggle availability immediately (owner is notified)</label>
            <div><button className="btn btn-primary" onClick={save} disabled={!canManage || saving}><Save size={15} /> {saving ? 'Saving…' : 'Save organisation settings'}</button>{!canManage ? <span className="muted small"> You need organisation update permission.</span> : null}</div>
          </div>
        </section>
        <div className="stack-lg">
          <MfaCard mfaEnabled={data.user.mfaEnabled} onChanged={reload} />
          <PasswordCard />
        </div>
      </div>
      <section className="card">
        <div className="card-head"><div><h2>Deployment & data notes</h2><p className="muted">Facts about this deployment.</p></div></div>
        <dl className="kv">
          <div><dt>Role</dt><dd>{data.roleLabel}</dd></div>
          <div><dt>Account</dt><dd>{data.user.email}</dd></div>
          <div><dt>Storage used</dt><dd>{fmtBytes(data.settings.mediaQuotaBytes ? undefined : undefined)} see Reports → Storage for live usage</dd></div>
          <div><dt>Email delivery</dt><dd>Not configured. Invitations are shared as copyable links; all in-app notifications are persistent.</dd></div>
          <div><dt>Owner MFA</dt><dd>Enrol in the card above. Set VF_REQUIRE_OWNER_MFA=true on the server to enforce enrolment before sensitive actions. A TV pairing code is never used as a second factor.</dd></div>
        </dl>
      </section>
    </div>
  )
}

function MfaCard({ mfaEnabled, onChanged }: { mfaEnabled: boolean; onChanged: () => void }) {
  const toast = useToast()
  const [setup, setSetup] = useState<any>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const startSetup = async () => {
    setError('')
    try { const r = await api('/auth/mfa/setup', { body: {} }); setSetup(r) } catch (e: any) { setError(e.message) }
  }
  const enable = async () => {
    setBusy(true); setError('')
    try { await api('/auth/mfa/enable', { body: { code } }); toast.push({ tone: 'success', title: 'Two-factor authentication enabled' }); setSetup(null); setCode(''); onChanged() } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  const disable = async () => {
    const c = window.prompt('Enter a current authenticator code or recovery code to disable MFA:')
    if (!c) return
    setBusy(true); setError('')
    try { await api('/auth/mfa/disable', { body: { code: c } }); toast.push({ tone: 'success', title: 'Two-factor authentication disabled' }); onChanged() } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <section className="card">
      <div className="card-head"><div><h2><ShieldCheck size={18} /> Two-factor authentication</h2><p className="muted">Recommended for owners. Uses any authenticator app (TOTP).</p></div><StatusPill tone={mfaEnabled ? 'success' : 'warning'}>{mfaEnabled ? 'Enabled' : 'Not set up'}</StatusPill></div>
      {error ? <div className="form-error" role="alert">{error}</div> : null}
      {mfaEnabled ? (
        <div><p>Your account is protected with a 6-digit authenticator code on every sign-in.</p><button className="btn btn-danger-ghost btn-sm" onClick={disable} disabled={busy}>Disable MFA</button></div>
      ) : setup ? (
        <div className="stack">
          <p>1. In your authenticator app choose “Add account” and enter this setup key (or open the otpauth link): </p>
          <div className="copy-row"><input className="input mono" readOnly value={setup.secret} onFocus={(e) => e.target.select()} /><button className="btn btn-secondary btn-sm" onClick={() => { navigator.clipboard?.writeText(setup.secret); toast.push({ tone: 'success', title: 'Key copied' }) }}><Copy size={14} /> Copy key</button></div>
          <div className="copy-row"><input className="input small" readOnly value={setup.otpauthUri} onFocus={(e) => e.target.select()} /><a className="btn btn-ghost btn-sm" href={setup.otpauthUri}>Open app link</a></div>
          <div><div className="field-label">Recovery codes — save these now, each works once</div><div className="recovery-grid">{setup.recoveryCodes.map((c: string) => <code key={c}>{c}</code>)}</div></div>
          <p>2. Enter the 6-digit code from the app to confirm:</p>
          <div className="row"><input className="input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" inputMode="numeric" maxLength={6} aria-label="Authenticator code" /><button className="btn btn-primary" onClick={enable} disabled={busy || code.length !== 6}>{busy ? 'Verifying…' : 'Enable MFA'}</button></div>
        </div>
      ) : (
        <div><p>Add a second step to sign-in. Recovery codes are shown once during setup and can restore access if you lose the app.</p><button className="btn btn-primary btn-sm" onClick={startSetup}><KeyRound size={15} /> Set up authenticator</button></div>
      )}
    </section>
  )
}

function PasswordCard() {
  const toast = useToast()
  const [cur, setCur] = useState(''); const [next, setNext] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState('')
  const change = async () => {
    setError(''); setBusy(true)
    try { await api('/auth/change-password', { body: { currentPassword: cur, newPassword: next } }); toast.push({ tone: 'success', title: 'Password changed', detail: 'Other sessions were signed out.' }); setCur(''); setNext('') }
    catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <section className="card">
      <div className="card-head"><div><h2><KeyRound size={18} /> Password</h2><p className="muted">Changing your password signs out your other sessions.</p></div></div>
      {error ? <div className="form-error" role="alert">{error}</div> : null}
      <div className="stack">
        <Field label="Current password"><input className="input" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
        <Field label="New password" hint="At least 8 characters."><input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
        <div><button className="btn btn-secondary btn-sm" onClick={change} disabled={busy || !cur || next.length < 8}>{busy ? 'Saving…' : 'Change password'}</button></div>
      </div>
    </section>
  )
}

export function HelpPage() {
  const playerUrl = `${window.location.origin}/player/`
  return (
    <div className="stack-lg">
      <PageHeader title="Help & Setup" subtitle="How the pieces connect, what works today, and what is honestly not included yet." />
      <div className="detail-grid">
        <section className="card">
          <div className="card-head"><div><h2><LifeBuoy size={18} /> From zero to a playing screen</h2></div></div>
          <ol className="help-steps">
            <li><strong>Open the player</strong> on the display device: <a href={playerUrl} target="_blank" rel="noreferrer" className="link-btn">{playerUrl} <ExternalLink size={12} /></a>. The player shows a 6-character code that expires after 8 minutes. No dashboard password is ever typed on the TV.</li>
            <li><strong>Pair it</strong> in Screens → Add screen. Enter the code, name the screen and choose the outlet. The player receives its own revocable device credential; the code itself is not a token.</li>
            <li><strong>Add media</strong> in Media Library (photos, videos). Files are validated by content, stored privately, and served only through authenticated routes.</li>
            <li><strong>Build your menu</strong> in Master Menu (items and prices), then Create Menu to pick items and a layout. Mark items sold out from Change · Quick Controls; linked displays update without redesign.</li>
            <li><strong>Design slides</strong> in Design Studio. Link a menu block or a bound product field for live data; everything else stays static.</li>
            <li><strong>Build a playlist</strong> of media, designs and menus with durations, then <strong>Publish</strong> it to chosen screens and, optionally, add schedule rules for time windows.</li>
            <li><strong>Watch delivery</strong> in Publish &amp; Releases: compiled → delivered → verified → applied. The screen reports its actual current item in Screens.</li>
          </ol>
        </section>
        <section className="card">
          <div className="card-head"><div><h2><MonitorSmartphone size={18} /> How playback stays reliable</h2></div></div>
          <ul className="help-list">
            <li>The player downloads and SHA-256 verifies every file in the release, then atomically activates the new generation and acknowledges it.</li>
            <li>If the network drops, it keeps playing its last verified release and evaluates cached schedule windows with the device clock and the rule’s timezone.</li>
            <li>Without connectivity it cannot receive new content or commands, and the dashboard shows the last reported state with “last seen” time. Offline does not mean playback stopped.</li>
            <li>Release generations increase monotonically. Late or duplicate acknowledgements cannot roll a screen backwards.</li>
            <li>Unpairing revokes the device credential immediately. An offline device cannot be wiped remotely until it reconnects — the UI states this.</li>
          </ul>
        </section>
      </div>
      <section className="card">
        <div className="card-head"><div><h2>Platform status and known limitations (honest scope)</h2><p className="muted">Checked against what is implemented in this codebase. Do not market features listed as not included.</p></div></div>
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Area</th><th>Status</th><th>Notes</th></tr></thead>
          <tbody>
            <tr><td>Browser player (TV browser, desktop, tablet, phone)</td><td><StatusPill tone="success">Working</StatusPill></td><td>Full pairing, download/verify/cache, offline playback, schedules, menus, designs, heartbeats, commands. Browser autoplay with sound can require a user gesture (the preview often starts muted); a closed browser cannot be auto-started or restarted by the server; storage is origin-scoped browser storage.</td></tr>
            <tr><td>Android TV / Google TV native package</td><td><StatusPill tone="warning">Not built</StatusPill></td><td>Targeted next. Needs a Kotlin/Media3 shell reusing this player core and manifest protocol, boot receiver, kiosk policy and D-pad PIN screen. Nothing here is a certified TV app.</td></tr>
            <tr><td>Samsung Tizen / LG webOS packages</td><td><StatusPill tone="warning">Not built</StatusPill></td><td>Separate web-TV packaging, store approval and capability testing required. They are not Android targets.</td></tr>
            <tr><td>Managed cloud deployment (PostgreSQL, object storage, CDN, email)</td><td><StatusPill tone="warning">Local profile only</StatusPill></td><td>This build runs as a single Node process with SQLite and local private file storage behind the same API. The data model and service layer are written to move to managed PostgreSQL + S3-compatible storage; email sending and hosted identity are not configured.</td></tr>
            <tr><td>Device reboot / kiosk lock / remote desktop</td><td><StatusPill tone="neutral">Not offered</StatusPill></td><td>Remote actions are limited to sync now, restart player app, clear obsolete cache and request diagnostics. No shell, no arbitrary file access.</td></tr>
            <tr><td>Background music tracks, split-screen zones, touch interactivity, live streams, POS integration</td><td><StatusPill tone="neutral">Deferred</StatusPill></td><td>Playlists are sequential. Audio policy affects video sound only. POS, ordering, billing, loyalty and AI features are out of scope.</td></tr>
          </tbody>
        </table></div>
      </section>
      <div className="detail-grid">
        <section className="card">
          <div className="card-head"><div><h2>Decisions and safe defaults</h2></div></div>
          <ul className="help-list">
            <li><strong>Product name:</strong> “Velocity Forze Digital Signage” is a working name under the Velocity Forze parent brand.</li>
            <li><strong>Availability:</strong> staff with permission toggle availability immediately for their own outlet scope; owners are notified and an audit entry is written. Timed auto-restore is supported per change (1 minute to 7 days).</li>
            <li><strong>Prices:</strong> only owners or franchise owners can apply a price directly. Everyone else proposes; approval re-validates and publishes. A pending request never changes a screen.</li>
            <li><strong>Role tokens:</strong> direct publishing is enabled for owner and franchise owner presets; other roles submit for approval.</li>
            <li><strong>Retention:</strong> rejected requests and audit records are kept. Media can only be archived when unreferenced, and deleted only after archiving.</li>
            <li><strong>Central vs local authority:</strong> represented by role + outlet scope. Legal franchise mandates and conflict policy still need business sign-off.</li>
          </ul>
        </section>
        <section className="card">
          <div className="card-head"><div><h2>For operators</h2></div></div>
          <ul className="help-list">
            <li>Health check: <a className="link-btn" href="/api/v1/health" target="_blank" rel="noreferrer">/api/v1/health</a></li>
            <li>Staff health endpoint: <code className="code-inline">GET /api/v1/internal/health</code> with header <code className="code-inline">X-Ops-Token</code> when <code className="code-inline">VF_OPS_TOKEN</code> is set. Disabled otherwise.</li>
            <li>System docs live in <code className="code-inline">platform/docs/</code>: architecture, data model, API, compatibility matrix, acceptance matrix, decisions, deployment and runbook.</li>
            <li>Backup: stop writes and copy the API data directory (SQLite database + private object storage). Restore is the reverse. Tested procedure is documented.</li>
            <li>Security: HTTP-only session cookie, CSRF header on writes, rate limits on sign-in/pairing, scrypt password hashes, hashed/signed device tokens, tenant checks on every route.</li>
          </ul>
          <Link to="/reports" className="link-btn">Open reports <ChevronRight size={14} /></Link>
        </section>
      </div>
    </div>
  )
}
