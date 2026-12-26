import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { SceneRenderer } from '@renderer/SceneRenderer.tsx'
import { resolvePlayback, formatMoney, type Manifest, type PlaylistEntry, type PlaylistData, type MenuData, type Scene } from '@shared/index.ts'
import { core, APP_VERSION, type PlayerState } from './sync/playerCore.ts'
import './styles.css'

function useViewport() {
  const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight })
  useEffect(() => {
    const on = () => setVp({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  return vp
}

function playlistData(manifest: Manifest, versionId: string): PlaylistData | null {
  if (manifest.playlists?.[versionId]) return manifest.playlists[versionId]
  if (manifest.defaultPlaylist?.versionId === versionId) return manifest.defaultPlaylist
  const sc = manifest.schedules.find((s) => s.playlist.versionId === versionId)
  return sc ? (sc.playlist as any) : null
}

function entryLabel(entry: PlaylistEntry, manifest: Manifest): string {
  if (entry.type === 'image' || entry.type === 'video') return manifest.assets[entry.assetId]?.name || `${entry.type} (${entry.assetId.slice(0, 6)})`
  if (entry.type === 'menu') return manifest.menus[entry.menuVersionId]?.name || 'Menu'
  return 'Design'
}

export default function App() {
  const state = useSyncExternalStore(core.subscribe, core.getState)
  useEffect(() => { core.boot() }, [])
  if (!state.ready) return <div className="boot-screen"><div className="boot-mark">V</div></div>
  if (!state.paired) return <PairScreen state={state} />
  return <PlayerScreen state={state} />
}

function PairScreen({ state }: { state: PlayerState }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t) }, [])
  const pairing = state.pairing
  const remaining = pairing ? Math.max(0, Math.round((Date.parse(pairing.expiresAt) - now) / 1000)) : 0
  const code = pairing ? pairing.code : ''
  return (
    <div className="pair-screen">
      <div className="pair-card">
        <div className="pair-brand"><span className="pair-mark">V</span><div><strong>VELOCITY FORZE</strong><small>Digital Signage Player</small></div></div>
        {state.notice ? <div className="pair-notice">{state.notice}</div> : null}
        {pairing ? (
          <>
            <h1>Pair this screen</h1>
            <p className="pair-help">On the dashboard open <strong>Screens → Add screen</strong> and enter this code. The code is single-use and expires in 8 minutes.</p>
            <div className="pair-code" aria-label={`Pairing code ${code.split('').join(' ')}`}>
              {code.slice(0, 3).split('').map((c, i) => <span key={i}>{c}</span>)}
              <em>–</em>
              {code.slice(3).split('').map((c, i) => <span key={i}>{c}</span>)}
            </div>
            <div className="pair-expire">Expires in {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')} · waiting for pairing…</div>
            <button className="pair-btn" onClick={() => core.createPairing()}>Get a new code</button>
          </>
        ) : (
          <>
            <h1>Connecting…</h1>
            <p className="pair-help">{state.pairingError || 'Contacting the signage server to get a pairing code.'}</p>
            <button className="pair-btn" onClick={() => core.createPairing()}>Retry now</button>
          </>
        )}
        <div className="pair-foot">Player {APP_VERSION} · A pairing code is never a login. The device gets its own revocable credential after pairing.</div>
      </div>
    </div>
  )
}

function PlayerScreen({ state }: { state: PlayerState }) {
  const manifest = state.manifest
  const vp = useViewport()
  const [tick, setTick] = useState(0)
  const [adminOpen, setAdminOpen] = useState(false)
  const [chrome, setChrome] = useState(false)
  const chromeTimer = useRef<any>(null)

  useEffect(() => { const t = setInterval(() => setTick((x) => x + 1), 1000); return () => clearInterval(t) }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.shiftKey && (e.key === 'I' || e.key === 'i')) setAdminOpen((v) => !v) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const wakeChrome = () => {
    setChrome(true)
    if (chromeTimer.current) clearTimeout(chromeTimer.current)
    chromeTimer.current = setTimeout(() => setChrome(false), 4000)
  }
  useEffect(() => () => { if (chromeTimer.current) clearTimeout(chromeTimer.current) }, [])

  const resolved = useMemo(() => (manifest ? resolvePlayback(manifest, new Date()) : null), [manifest, tick])
  const playlist = resolved && manifest ? playlistData(manifest, resolved.playlist.versionId) : null
  const playlistKey = resolved && playlist ? `${resolved.source}:${playlist.versionId}` : null
  const [pos, setPos] = useState<{ key: string | null; index: number }>({ key: null, index: 0 })
  const index = pos.key === playlistKey ? pos.index : 0
  const entries = playlist?.entries || []
  const entry: PlaylistEntry | null = entries.length > 0 ? entries[index % entries.length] : null
  const entryKey = entry ? `${playlistKey}|${index}|${entry.id}` : ''

  const finishRef = useRef<(() => void) | null>(null)
  const manifestRef = useRef(manifest); manifestRef.current = manifest
  const resolvedRef = useRef(resolved); resolvedRef.current = resolved

  useEffect(() => {
    if (!entry || !playlistKey) {
      core.setPlayback({ state: 'idle', currentItem: null, activeSource: null })
      return
    }
    const m = manifestRef.current!
    const startedAt = new Date().toISOString()
    const label = entryLabel(entry, m)
    const r = resolvedRef.current
    const activeSource = r?.source === 'schedule' ? `schedule:${r.scheduleName || 'schedule'}` : 'default'
    core.setPlayback({ state: 'playing', currentItem: { type: entry.type, label, startedAt }, activeSource })
    core.pushPlaybackEvent({ itemType: entry.type, itemLabel: label, eventType: 'started', startedAt })
    let done = false
    let timer: any = null
    const key = playlistKey
    const finish = () => {
      if (done) return
      done = true
      core.pushPlaybackEvent({ itemType: entry.type, itemLabel: label, eventType: 'ended', startedAt, endedAt: new Date().toISOString() })
      setPos((p) => ({ key, index: (p.key === key ? p.index : 0) + 1 }))
    }
    finishRef.current = finish
    if (entry.type !== 'video') {
      timer = setTimeout(finish, Math.max(500, Number(entry.durationMs) || 8000))
    } else if (entry.trimEndMs) {
      timer = setTimeout(finish, Math.max(500, entry.trimEndMs - (entry.trimStartMs || 0)))
    }
    return () => {
      if (timer) clearTimeout(timer)
      if (!done) {
        done = true
        core.pushPlaybackEvent({ itemType: entry.type, itemLabel: label, eventType: 'ended', startedAt, endedAt: new Date().toISOString() })
      }
      if (finishRef.current === finish) finishRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryKey])

  const mode = manifest?.config?.orientationMode || 'fixed'
  const orientation = mode === 'auto' ? (vp.w >= vp.h ? 'landscape' : 'portrait') : (manifest?.config?.orientation || 'landscape')
  const SW = orientation === 'portrait' ? 1080 : 1920
  const SH = orientation === 'portrait' ? 1920 : 1080
  const scale = Math.min(vp.w / SW, vp.h / SH)

  const tapToUnmute = () => {
    const ap = manifest?.audioPolicy
    if (!ap || ap.mode !== 'video_only' || !(ap.volume > 0)) return
    const v = document.querySelector('.stage-wrap video') as HTMLVideoElement | null
    if (v && v.muted) {
      v.muted = false
      v.volume = Math.min(1, Math.max(0, ap.volume ?? 0.8))
      v.play().catch(() => { v.muted = true })
      core.setNotice(null)
    }
  }
  const toggleFullscreen = () => {
    try {
      if (document.fullscreenElement) document.exitFullscreen()
      else document.documentElement.requestFullscreen?.()
    } catch { /* not supported */ }
  }

  return (
    <div className={`player-root ${chrome || adminOpen ? 'chrome-visible' : ''}`} onMouseMove={wakeChrome} onTouchStart={wakeChrome}>
      <div className="stage-wrap" onClick={tapToUnmute}>
        <div className="stage" style={{ width: SW, height: SH, transform: `scale(${scale})` }}>
          {!manifest || !entry ? (
            <IdleScreen state={state} resolved={!!resolved} />
          ) : (
            <EntryView key={entryKey} entry={entry} manifest={manifest} dims={{ w: SW, h: SH }} onEnded={() => finishRef.current?.()} />
          )}
        </div>
      </div>

      {!state.online ? <div className="corner-badge badge-offline">Offline — playing local content</div> : null}
      {state.online && state.syncError ? <div className="corner-badge badge-error">Update problem: {state.syncError}</div> : null}
      {state.online && !state.syncError && state.syncing ? <div className="corner-badge badge-info">Updating content…</div> : null}

      {chrome && !adminOpen ? (
        <div className="controls-strip">
          <button onClick={() => core.syncNow()}>Sync now</button>
          <button onClick={toggleFullscreen}>Fullscreen</button>
          <button onClick={() => setAdminOpen(true)}>Admin</button>
        </div>
      ) : null}

      {adminOpen ? <AdminOverlay state={state} onClose={() => setAdminOpen(false)} /> : null}
    </div>
  )
}

function IdleScreen({ state, resolved }: { state: PlayerState; resolved: boolean }) {
  return (
    <div className="idle-screen">
      <div className="idle-mark">V</div>
      {!state.manifest ? (
        <>
          <h2>Waiting for content</h2>
          <p>This screen is paired{state.screen ? ` as “${state.screen.name}”` : ''}. Publish a playlist to it from the dashboard.</p>
        </>
      ) : !resolved ? (
        <>
          <h2>No active playlist right now</h2>
          <p>None of the scheduled playlists apply at this time and no default playlist is set. Playback starts automatically when a schedule window opens.</p>
        </>
      ) : (
        <>
          <h2>Playlist is empty</h2>
          <p>The active playlist has no items. Add items in the dashboard and publish again.</p>
        </>
      )}
    </div>
  )
}

function EntryView({ entry, manifest, dims, onEnded }: { entry: PlaylistEntry; manifest: Manifest; dims: { w: number; h: number }; onEnded: () => void }) {
  if (entry.type === 'image' || entry.type === 'video') {
    const url = core.getAssetUrl(entry.assetId)
    const asset = manifest.assets[entry.assetId]
    if (!url) return <div className="slide-missing">Media “{asset?.name || entry.assetId}” is not available in the local cache yet.</div>
    if (entry.type === 'image') return <img className="slide-media" src={url} alt={asset?.name || ''} style={{ objectFit: entry.fit || 'cover' }} draggable={false} />
    const ap = manifest.audioPolicy || { mode: 'video_only', volume: 0.8 }
    const muted = ap.mode === 'mute_all' || !(Number(ap.volume) > 0)
    return <VideoSlide src={url} startMs={entry.trimStartMs || 0} muted={muted} volume={Math.min(1, Math.max(0, Number(ap.volume ?? 0.8)))} onEnded={onEnded} />
  }
  if (entry.type === 'design') {
    const scene: Scene | undefined = manifest.designs[entry.designVersionId]
    if (!scene) return <div className="slide-missing">This design is not part of the release.</div>
    const s = Math.min(dims.w / scene.width, dims.h / scene.height)
    return (
      <div className="design-fit">
        <div style={{ width: scene.width, height: scene.height, flex: 'none', transform: `scale(${s})`, transformOrigin: 'center center' }}>
          <SceneRenderer scene={scene} menus={manifest.menus} getAssetUrl={core.getAssetUrl} />
        </div>
      </div>
    )
  }
  const menu = entry.type === 'menu' ? manifest.menus[entry.menuVersionId] : undefined
  if (!menu) return <div className="slide-missing">This menu is not part of the release.</div>
  return <MenuSlide menu={menu} dims={dims} />
}

function VideoSlide({ src, startMs, muted, volume, onEnded }: { src: string; startMs: number; muted: boolean; volume: number; onEnded: () => void }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const v = ref.current
    if (!v) return
    let cancelled = false
    v.muted = muted
    v.volume = volume
    const seek = () => { if (startMs > 0) { try { v.currentTime = startMs / 1000 } catch { /* ignore */ } } }
    v.addEventListener('loadedmetadata', seek)
    const attempt = v.play()
    if (attempt && typeof attempt.catch === 'function') {
      attempt.catch(() => {
        if (cancelled) return
        v.muted = true
        core.setNotice('The browser blocked sound until a tap. Tap the screen once to enable sound, or set this device browser to allow autoplay with sound.')
        v.play().catch(() => { /* autoplay blocked entirely; waits for a user gesture */ })
      })
    }
    return () => { cancelled = true; v.removeEventListener('loadedmetadata', seek) }
  }, [src])
  return <video ref={ref} className="slide-media" src={src} playsInline autoPlay onEnded={onEnded} />
}

function MenuSlide({ menu, dims }: { menu: MenuData; dims: { w: number; h: number } }) {
  const portrait = dims.h > dims.w
  const items = menu.items.filter((it) => it.available || menu.unavailablePolicy !== 'hide')
  const groups = menu.categories.map((c) => ({ category: c, items: items.filter((i) => i.categoryId === c.id) })).filter((g) => g.items.length > 0)
  const total = groups.reduce((n, g) => n + g.items.length, 0)
  const columns = total > (portrait ? 8 : 10) ? 2 : 1
  const cols: (typeof groups)[] = Array.from({ length: columns }, () => [])
  const weights = Array.from({ length: columns }, () => 0)
  for (const g of groups) {
    let mi = 0
    for (let i = 1; i < columns; i++) if (weights[i] < weights[mi]) mi = i
    cols[mi].push(g)
    weights[mi] += g.items.length + 1.5
  }
  const titleSize = portrait ? 72 : 52
  const catSize = portrait ? 32 : 28
  const itemSize = portrait ? 36 : 30
  const descSize = portrait ? 24 : 20
  return (
    <div className="menu-slide" style={{ padding: portrait ? '70px 60px' : '46px 64px' }}>
      <div className="menu-slide-title" style={{ fontSize: titleSize }}>{menu.title || menu.name}</div>
      <div className="menu-slide-cols" style={{ gap: portrait ? 36 : 52, columnCount: 1 }}>
        {cols.map((col, ci) => (
          <div key={ci} className="menu-slide-col">
            {col.map((g) => (
              <div key={g.category.id}>
                <div className="menu-slide-cat" style={{ fontSize: catSize }}>{g.category.name}</div>
                <div className="menu-slide-items" style={{ rowGap: portrait ? 16 : 18 }}>
                  {g.items.map((it) => {
                    const un = !it.available
                    const strike = un && menu.unavailablePolicy === 'strike'
                    const img = it.imageAssetId ? core.getAssetUrl(it.imageAssetId) : null
                    return (
                      <div key={it.id} className={`menu-slide-item ${un && menu.unavailablePolicy === 'dim' ? 'dim' : ''}`} style={{ columnGap: Math.round(itemSize * 0.5) }}>
                        {img ? <img src={img} alt="" draggable={false} style={{ width: Math.round(itemSize * 2.2), height: Math.round(itemSize * 2.2), borderRadius: Math.round(itemSize * 0.35) }} /> : null}
                        <div className="menu-slide-item-main">
                          <div className="menu-slide-item-row">
                            <span style={{ fontSize: itemSize, textDecoration: strike ? 'line-through' : 'none' }}>{it.name}</span>
                            <span className="menu-slide-price" style={{ fontSize: itemSize, textDecoration: strike ? 'line-through' : 'none' }}>{formatMoney(it.priceMinor, menu.currency)}</span>
                          </div>
                          {it.description ? <div className="menu-slide-desc" style={{ fontSize: descSize }}>{it.description}</div> : null}
                          {un ? <span className="menu-slide-badge" style={{ fontSize: Math.round(itemSize * 0.58) }}>{menu.unavailableLabel}</span> : null}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

function AdminOverlay({ state, onClose }: { state: PlayerState; onClose: () => void }) {
  const [confirmForget, setConfirmForget] = useState(false)
  const fmt = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(0, Math.round(n / 1024))} KB`)
  return (
    <div className="admin-overlay" onClick={onClose}>
      <div className="admin-panel" onClick={(e) => e.stopPropagation()}>
        <div className="admin-head">
          <div><strong>Player diagnostics</strong><small>{state.screen?.name} · {state.screen?.orgName} · {state.screen?.locationName}</small></div>
          <button className="admin-x" onClick={onClose} aria-label="Close diagnostics">✕</button>
        </div>
        <dl className="admin-grid">
          <div><dt>App version</dt><dd>{APP_VERSION} (browser player)</dd></div>
          <div><dt>Connection</dt><dd>{state.online ? 'Online' : 'Offline — playing cached content'}</dd></div>
          <div><dt>Active generation</dt><dd>{state.generation || '—'}</dd></div>
          <div><dt>Manifest hash</dt><dd className="mono">{state.manifestHash ? state.manifestHash.slice(0, 16) + '…' : '—'}</dd></div>
          <div><dt>Last sync</dt><dd>{state.lastSyncAt ? new Date(state.lastSyncAt).toLocaleTimeString() : '—'}</dd></div>
          <div><dt>Last sync error</dt><dd>{state.syncError || 'None'}</dd></div>
          <div><dt>Cached release files</dt><dd>{state.assetCount} file(s), {fmt(state.cacheBytes)}</dd></div>
          <div><dt>Apply acknowledgement</dt><dd>{state.pendingApply ? 'Pending — will retry' : 'Confirmed'}</dd></div>
          <div><dt>Screen info</dt><dd>{window.screen?.width}×{window.screen?.height}, window {window.innerWidth}×{window.innerHeight}</dd></div>
          <div><dt>Device time</dt><dd>{new Date().toLocaleString()}</dd></div>
        </dl>
        {state.notice ? <div className="admin-notice">{state.notice}</div> : null}
        <div className="admin-actions">
          <button onClick={() => core.syncNow()}>Sync now</button>
          <button onClick={() => core.pollCommands()}>Check commands</button>
          <button onClick={() => location.reload()}>Reload app</button>
          {!confirmForget ? (
            <button className="danger" onClick={() => setConfirmForget(true)}>Forget this device…</button>
          ) : (
            <button className="danger" onClick={() => { core.unpairLocal('This player was reset locally. Enter a new code on the dashboard to pair it again.'); onClose() }}>Confirm: forget device</button>
          )}
          <button onClick={onClose}>Close</button>
        </div>
        <p className="admin-hint">Open this panel with a mouse/touch (Admin button) or Shift+I. Forgetting the device only clears local data; use the dashboard to unpair and revoke the credential.</p>
      </div>
    </div>
  )
}
