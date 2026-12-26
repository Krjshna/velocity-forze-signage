import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import {
  LayoutDashboard, Monitor, Images, PenTool, ListVideo, UtensilsCrossed, ChefHat, Zap, CalendarDays,
  Rocket, CheckSquare, Store, Users, BarChart3, Settings as SettingsIcon, LifeBuoy, Bell, Menu as MenuIcon, LogOut, ChevronDown, Plus, X,
} from 'lucide-react'
import { api, setCsrfToken, setOrgHeader } from './api'
import { ToastContext, ToastHost, useToasts, Spinner } from './ui'
import AuthPage, { InvitePage } from './pages/Auth'
import OverviewPage from './pages/Overview'
import { ScreensPage, ScreenDetailPage } from './pages/Screens'
import MediaPage from './pages/Media'
import { DesignsPage, DesignEditorPage } from './pages/Studio'
import { MenusPage } from './pages/Menus'
import { PlaylistsPage, PlaylistEditorPage } from './pages/Playlists'
import SchedulePage from './pages/Schedule'
import ReleasesPage from './pages/Releases'
import ApprovalsPage from './pages/Approvals'
import { LocationsPage, TeamPage } from './pages/Team'
import ReportsPage from './pages/Reports'
import { SettingsPage, HelpPage } from './pages/Settings'

export type AppContextValue = {
  me: any
  refreshMe: () => Promise<void>
  locationId: string
  setLocationId: (v: string) => void
  hasPerm: (p: string) => boolean
  orgQuery: () => string
}

const AppContext = createContext<AppContextValue>(null as any)
export function useApp() { return useContext(AppContext) }

type NavItem = { to: string; label: string; icon: React.ReactNode; perm?: string; end?: boolean }
type NavSection = { title?: string; items: NavItem[] }

const NAV: NavSection[] = [
  { items: [{ to: '/', label: 'Overview', icon: <LayoutDashboard size={18} />, end: true }] },
  {
    title: 'Operate',
    items: [
      { to: '/screens', label: 'Screens', icon: <Monitor size={18} />, perm: 'devices.read' },
      { to: '/schedule', label: 'Schedule', icon: <CalendarDays size={18} />, perm: 'schedules.read' },
      { to: '/releases', label: 'Publish & Releases', icon: <Rocket size={18} />, perm: 'releases.read' },
      { to: '/approvals', label: 'Approvals', icon: <CheckSquare size={18} />, perm: 'org.read' },
    ],
  },
  {
    title: 'Content',
    items: [
      { to: '/media', label: 'Media Library', icon: <Images size={18} />, perm: 'media.read' },
      { to: '/studio', label: 'Design Studio', icon: <PenTool size={18} />, perm: 'designs.read' },
      { to: '/playlists', label: 'Playlists', icon: <ListVideo size={18} />, perm: 'playlists.read' },
    ],
  },
  {
    title: 'Dynamic Menu',
    items: [
      { to: '/menus/catalogue', label: 'Master Menu', icon: <UtensilsCrossed size={18} />, perm: 'menus.read' },
      { to: '/menus/create', label: 'Create Menu', icon: <ChefHat size={18} />, perm: 'menus.read' },
      { to: '/menus/change', label: 'Change · Quick Controls', icon: <Zap size={18} />, perm: 'menus.read' },
    ],
  },
  {
    title: 'Manage',
    items: [
      { to: '/locations', label: 'Outlets & Groups', icon: <Store size={18} />, perm: 'locations.read' },
      { to: '/team', label: 'Team & Permissions', icon: <Users size={18} />, perm: 'members.read' },
      { to: '/reports', label: 'Reports', icon: <BarChart3 size={18} />, perm: 'reports.read' },
      { to: '/settings', label: 'Settings', icon: <SettingsIcon size={18} />, perm: 'org.read' },
      { to: '/help', label: 'Help & Setup', icon: <LifeBuoy size={18} /> },
    ],
  },
]

function NotificationBell() {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<any[]>([])
  const [unread, setUnread] = useState(0)
  const navigate = useNavigate()
  const load = useCallback(() => {
    api('/notifications/unread-count').then((r) => setUnread(r.unread)).catch(() => {})
  }, [])
  useEffect(() => {
    load()
    const t = setInterval(load, 25000)
    return () => clearInterval(t)
  }, [load])
  const openInbox = async () => {
    setOpen((v) => !v)
    if (!open) {
      try { const r = await api('/notifications'); setItems(r.notifications); setUnread(r.unread) } catch {}
    }
  }
  const go = async (n: any) => {
    if (!n.readAt) {
      try { await api(`/notifications/${n.id}/read`, { method: 'POST', body: undefined }); setItems((cur) => cur.map((x) => x.id === n.id ? { ...x, readAt: new Date().toISOString() } : x)); setUnread((u) => Math.max(0, u - 1)) } catch {}
    }
    setOpen(false)
    if (n.link) navigate(n.link.replace(/^\/app/, ''))
  }
  const markAll = async () => {
    try { await api('/notifications/read-all', { method: 'POST', body: undefined }); setItems((cur) => cur.map((x) => ({ ...x, readAt: x.readAt || new Date().toISOString() }))); setUnread(0) } catch {}
  }
  return (
    <div className="menu-wrap">
      <button className="icon-btn bell" aria-label={`Notifications, ${unread} unread`} onClick={openInbox}>
        <Bell size={19} />
        {unread > 0 ? <span className="bell-count">{unread > 99 ? '99+' : unread}</span> : null}
      </button>
      {open ? (
        <>
          <div className="menu-scrim" onClick={() => setOpen(false)} />
          <div className="dropdown notif-drop">
            <div className="dropdown-head"><strong>Notifications</strong><button className="link-btn" onClick={markAll} disabled={unread === 0}>Mark all read</button></div>
            <div className="notif-list">
              {items.length === 0 ? <div className="notif-empty">No notifications yet.</div> : items.map((n) => (
                <button key={n.id} className={`notif-item ${n.readAt ? '' : 'unread'}`} onClick={() => go(n)}>
                  <span className="notif-dot" />
                  <span><strong>{n.title}</strong><small>{n.body}</small><em>{new Date(n.createdAt).toLocaleString()}</em></span>
                </button>
              ))}
            </div>
          </div>
        </>
      ) : null}
    </div>
  )
}

function Layout({ children }: { children: React.ReactNode }) {
  const { me, refreshMe, locationId, setLocationId, hasPerm } = useApp()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [pendingApprovals, setPendingApprovals] = useState(0)
  const location = useLocation()
  const navigate = useNavigate()
  useEffect(() => { setMobileOpen(false); setAccountOpen(false) }, [location.pathname])
  useEffect(() => {
    api('/approvals?status=pending').then((r) => setPendingApprovals(r.approvals.filter((a: any) => a.canDecide || a.canWithdraw).length)).catch(() => {})
  }, [location.pathname])

  const switchOrg = async (orgId: string) => {
    const m = me.memberships.find((x: any) => x.orgId === orgId)
    if (!m) return
    setOrgHeader(m.id)
    await refreshMe()
    setLocationId('all')
  }
  const signOut = async () => {
    try { await api('/auth/signout', { method: 'POST' }) } catch {}
    window.location.href = '/app/signin'
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileOpen ? 'open' : ''}`} aria-label="Main navigation">
        <div className="side-brand">
          <img src="/api/v1/brand/logo" alt="" width={26} height={26} onError={(e) => { (e.currentTarget as any).style.display = 'none' }} />
          <div><strong>Velocity Forze</strong><span>Digital Signage</span></div>
        </div>
        <nav className="side-nav">
          {NAV.map((sec, i) => {
            const items = sec.items.filter((it) => !it.perm || hasPerm(it.perm))
            if (items.length === 0) return null
            return (
              <div key={i} className="nav-section">
                {sec.title ? <div className="nav-title">{sec.title}</div> : null}
                {items.map((it) => (
                  <NavLink key={it.to} to={it.to} end={it.end} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
                    {it.icon}<span>{it.label}</span>
                    {it.to === '/approvals' && pendingApprovals > 0 ? <span className="nav-badge">{pendingApprovals}</span> : null}
                  </NavLink>
                ))}
              </div>
            )
          })}
        </nav>
        <div className="side-foot">
          <Link to="/player-link" className="side-foot-link" onClick={(e) => { e.preventDefault(); window.open('/player/', '_blank') }}>
            Open player app ↗
          </Link>
          <span className="side-version">v1.0.0 · local deployment</span>
        </div>
      </aside>
      {mobileOpen ? <div className="side-scrim" onClick={() => setMobileOpen(false)} /> : null}
      <div className="main-col">
        <header className="topbar">
          <button className="icon-btn mobile-only" aria-label="Open navigation" onClick={() => setMobileOpen(true)}><MenuIcon size={20} /></button>
          <div className="scope-controls">
            {me.memberships.length > 1 ? (
              <select className="scope-select" aria-label="Organisation" value={me.memberships.find((m: any) => m.orgId === me.activeOrgId)?.id || ''} onChange={(e) => switchOrg(me.memberships.find((m: any) => m.id === e.target.value).orgId)}>
                {me.memberships.map((m: any) => <option key={m.id} value={m.id}>{m.orgName}</option>)}
              </select>
            ) : <span className="org-name">{me.org?.name}</span>}
            {me.locations.length > 1 ? (
              <select className="scope-select" aria-label="Outlet filter" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                <option value="all">All outlets</option>
                {me.locations.map((l: any) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            ) : <span className="org-name muted">{me.locations[0]?.name}</span>}
          </div>
          <div className="topbar-right">
            {hasPerm('devices.pair') ? <Link to="/screens?add=1" className="btn btn-primary btn-sm"><Plus size={16} /> Add screen</Link> : null}
            <NotificationBell />
            <div className="menu-wrap">
              <button className="account-btn" onClick={() => setAccountOpen((v) => !v)} aria-expanded={accountOpen}>
                <span className="avatar">{me.user.name.slice(0, 1).toUpperCase()}</span>
                <span className="account-meta"><strong>{me.user.name}</strong><small>{me.roleLabel}</small></span>
                <ChevronDown size={15} />
              </button>
              {accountOpen ? (
                <>
                  <div className="menu-scrim" onClick={() => setAccountOpen(false)} />
                  <div className="dropdown account-drop">
                    <div className="dropdown-head"><div><strong>{me.user.name}</strong><small>{me.user.email}</small></div></div>
                    <button className="drop-item" onClick={() => { setAccountOpen(false); navigate('/settings') }}><SettingsIcon size={16} /> Account & security</button>
                    <button className="drop-item" onClick={signOut}><LogOut size={16} /> Sign out</button>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </header>
        <main className="page">{children}</main>
      </div>
    </div>
  )
}

function Protected({ children }: { children: React.ReactNode }) {
  const { me } = useApp()
  if (!me) return <Navigate to="/signin" replace />
  return <Layout>{children}</Layout>
}

function Router() {
  const { me } = useApp()
  return (
    <Routes>
      <Route path="/signin" element={me ? <Navigate to="/" replace /> : <AuthPage mode="signin" />} />
      <Route path="/signup" element={me ? <Navigate to="/" replace /> : <AuthPage mode="signup" />} />
      <Route path="/invite/:token" element={<InvitePage />} />
      <Route path="/" element={<Protected><OverviewPage /></Protected>} />
      <Route path="/screens" element={<Protected><ScreensPage /></Protected>} />
      <Route path="/screens/:id" element={<Protected><ScreenDetailPage /></Protected>} />
      <Route path="/media" element={<Protected><MediaPage /></Protected>} />
      <Route path="/studio" element={<Protected><DesignsPage /></Protected>} />
      <Route path="/studio/:id" element={<Protected><DesignEditorPage /></Protected>} />
      <Route path="/playlists" element={<Protected><PlaylistsPage /></Protected>} />
      <Route path="/playlists/:id" element={<Protected><PlaylistEditorPage /></Protected>} />
      <Route path="/menus/:tab" element={<Protected><MenusPage /></Protected>} />
      <Route path="/menus" element={<Navigate to="/menus/catalogue" replace />} />
      <Route path="/schedule" element={<Protected><SchedulePage /></Protected>} />
      <Route path="/releases" element={<Protected><ReleasesPage /></Protected>} />
      <Route path="/approvals" element={<Protected><ApprovalsPage /></Protected>} />
      <Route path="/locations" element={<Protected><LocationsPage /></Protected>} />
      <Route path="/team" element={<Protected><TeamPage /></Protected>} />
      <Route path="/reports" element={<Protected><ReportsPage /></Protected>} />
      <Route path="/settings" element={<Protected><SettingsPage /></Protected>} />
      <Route path="/help" element={<Protected><HelpPage /></Protected>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

export default function App() {
  const [me, setMe] = useState<any>(null)
  const [booting, setBooting] = useState(true)
  const [locationId, setLocationIdState] = useState<string>(() => localStorage.getItem('vf_location') || 'all')
  const { toasts, push, dismiss } = useToasts()

  const refreshMe = useCallback(async () => {
    try {
      const d = await api('/me')
      setCsrfToken(d.csrfToken)
      setMe(d)
    } catch {
      setMe(null)
    } finally { setBooting(false) }
  }, [])
  useEffect(() => { refreshMe() }, [refreshMe])

  useEffect(() => {
    const onUnauth = () => setMe(null)
    window.addEventListener('vf:unauthorized', onUnauth)
    return () => window.removeEventListener('vf:unauthorized', onUnauth)
  }, [])

  // Reset stale CSRF token whenever the tab regains focus so expired sessions recover gracefully.
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible') api('/me').then((d) => setCsrfToken(d.csrfToken)).catch(() => {}) }
    document.addEventListener('visibilitychange', onFocus)
    return () => document.removeEventListener('visibilitychange', onFocus)
  }, [])

  const setLocationId = useCallback((v: string) => {
    localStorage.setItem('vf_location', v)
    setLocationIdState(v)
  }, [])

  const hasPerm = useCallback((p: string) => !!me?.permissions?.includes(p), [me])
  const orgQuery = useCallback(() => (locationId && locationId !== 'all' ? `locationId=${encodeURIComponent(locationId)}` : ''), [locationId])

  const ctx: AppContextValue = useMemo(() => ({ me, refreshMe, locationId, setLocationId, hasPerm, orgQuery }), [me, refreshMe, locationId, setLocationId, hasPerm, orgQuery])

  return (
    <ToastContext.Provider value={{ push }}>
      <AppContext.Provider value={ctx}>
        <BrowserRouter basename="/app">
          {booting ? <div className="boot-screen"><Spinner label="Starting Velocity Forze…" /></div> : <Router />}
        </BrowserRouter>
        <ToastHost toasts={toasts} onDismiss={dismiss} />
      </AppContext.Provider>
    </ToastContext.Provider>
  )
}
