import React, { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, setCsrfToken } from '../api'

export default function AuthPage({ mode }: { mode: 'signin' | 'signup' }) {
  const navigate = useNavigate()
  const [form, setForm] = useState({ name: '', email: '', password: '', orgName: '', locationName: '', timezone: 'Asia/Kolkata', currency: 'INR' })
  const [code, setCode] = useState('')
  const [mfaRequired, setMfaRequired] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(''); setBusy(true)
    try {
      if (mode === 'signin') {
        await api('/auth/signin', { method: 'POST', body: { email: form.email, password: form.password, code: mfaRequired ? code : undefined } })
        window.location.href = '/app/'
        return
      }
      if (form.password.length < 8) { setError('Password must be at least 8 characters.'); setBusy(false); return }
      const r = await api('/auth/signup', { method: 'POST', body: form })
      setCsrfToken(r.csrfToken)
      window.location.href = '/app/'
    } catch (err: any) {
      if (err.code === 'MFA_REQUIRED' || err.code === 'INVALID_MFA_CODE') {
        setMfaRequired(true)
        setError(err.code === 'INVALID_MFA_CODE' ? 'That code is not valid. Try again.' : '')
      } else setError(err.message)
    } finally { setBusy(false) }
  }

  return (
    <div className="auth-page">
      <div className="auth-art">
        <div className="auth-brand"><span className="auth-logo">VF</span><div><strong>Velocity Forze</strong><span>Digital Signage</span></div></div>
        <div className="auth-pitch">
          <h1>Menus, offers and promotions on every screen. Updated from one place.</h1>
          <ul>
            <li>Pair a screen with a code in under a minute.</li>
            <li>Design menus with live prices and availability.</li>
            <li>Keep playing through network drops with verified local files.</li>
            <li>Know which screens actually applied each release.</li>
          </ul>
        </div>
        <p className="auth-foot">Working name: Velocity Forze Digital Signage · velocityforze.com</p>
      </div>
      <div className="auth-panel">
        <form className="auth-card" onSubmit={submit} noValidate>
          <h2>{mode === 'signin' ? 'Sign in to your workspace' : 'Create your workspace'}</h2>
          <p className="muted">{mode === 'signin' ? 'Use your email or login ID and password.' : 'Start with one outlet. You can add more later.'}</p>
          {error ? <div className="form-error" role="alert">{error}</div> : null}
          {mode === 'signup' ? (
            <>
              <label className="field"><span className="field-label">Your name</span><input className="input" autoComplete="name" value={form.name} onChange={(e) => set('name', e.target.value)} required /></label>
              <label className="field"><span className="field-label">Business name</span><input className="input" value={form.orgName} onChange={(e) => set('orgName', e.target.value)} placeholder="e.g. Spice Kitchen" required /></label>
              <div className="form-row-2">
                <label className="field"><span className="field-label">First outlet name</span><input className="input" value={form.locationName} onChange={(e) => set('locationName', e.target.value)} placeholder="Main Outlet" /></label>
                <label className="field"><span className="field-label">Currency</span><select className="input" value={form.currency} onChange={(e) => set('currency', e.target.value)}><option value="INR">INR ₹</option><option value="USD">USD $</option><option value="AED">AED</option><option value="GBP">GBP £</option></select></label>
              </div>
              <label className="field"><span className="field-label">Timezone</span><select className="input" value={form.timezone} onChange={(e) => set('timezone', e.target.value)}><option value="Asia/Kolkata">Asia/Kolkata (India)</option><option value="Asia/Dubai">Asia/Dubai</option><option value="Europe/London">Europe/London</option><option value="America/New_York">America/New_York</option><option value="UTC">UTC</option></select></label>
            </>
          ) : null}
          <label className="field"><span className="field-label">{mode === 'signin' ? 'Email or login ID' : 'Work email'}</span><input className="input" type={mode === 'signin' ? 'text' : 'email'} autoComplete={mode === 'signin' ? 'username' : 'email'} value={form.email} onChange={(e) => set('email', e.target.value)} required /></label>
          <label className="field"><span className="field-label">Password</span><input className="input" type="password" autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} value={form.password} onChange={(e) => set('password', e.target.value)} required minLength={8} /></label>
          {mfaRequired ? (
            <label className="field"><span className="field-label">Authenticator code or recovery code</span><input className="input" value={code} onChange={(e) => setCode(e.target.value)} autoFocus placeholder="6-digit code" required /></label>
          ) : null}
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : 'Create workspace'}</button>
          <p className="auth-switch">
            {mode === 'signin' ? <>New to Velocity Forze? <Link to="/signup">Create a workspace</Link></> : <>Already have an account? <Link to="/signin">Sign in</Link></>}
          </p>
        </form>
      </div>
    </div>
  )
}

export function InvitePage() {
  const { token } = useParams()
  const navigate = useNavigate()
  const [info, setInfo] = useState<any>(null)
  const [error, setError] = useState('')
  const [form, setForm] = useState({ name: '', password: '' })
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api(`/invites/${token}`).then(setInfo).catch((e) => setError(e.message))
  }, [token])

  const accept = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      await api(`/invites/${token}/accept`, { method: 'POST', body: { name: form.name, password: form.password } })
      window.location.href = '/app/'
    } catch (err: any) {
      if (err.code === 'ACCOUNT_EXISTS') {
        navigate('/signin')
      } else setError(err.message)
    } finally { setBusy(false) }
  }

  return (
    <div className="auth-page">
      <div className="auth-art">
        <div className="auth-brand"><span className="auth-logo">VF</span><div><strong>Velocity Forze</strong><span>Digital Signage</span></div></div>
        <div className="auth-pitch"><h1>You were invited to a workspace.</h1></div>
        <p className="auth-foot">Working name: Velocity Forze Digital Signage</p>
      </div>
      <div className="auth-panel">
        <form className="auth-card" onSubmit={accept}>
          <h2>Accept invitation</h2>
          {error ? <div className="form-error" role="alert">{error}</div> : null}
          {!info && !error ? <p className="muted">Checking invitation…</p> : null}
          {info ? (
            info.expired ? <p className="form-error">This invitation is expired or was already used. Ask the owner for a new link.</p> : (
              <>
                <p>Join <strong>{info.orgName}</strong> as <strong>{info.roleLabel}</strong>.</p>
                <p className="muted">Invited email: {info.email}</p>
                {info.accountExists ? (
                  <p>An account already exists for this email. <Link to="/signin">Sign in</Link>, then open this invitation link again.</p>
                ) : (
                  <>
                    <label className="field"><span className="field-label">Your name</span><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
                    <label className="field"><span className="field-label">Create a password</span><input className="input" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required minLength={8} /></label>
                    <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Joining…' : 'Accept and join'}</button>
                  </>
                )}
              </>
            )
          ) : null}
        </form>
      </div>
    </div>
  )
}
