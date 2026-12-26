import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft, Plus, Play, Pause, SkipBack, SkipForward, Trash2, Copy, ChevronUp, ChevronDown, Save, Rocket, Film, Image as ImageIcon,
  PenTool, UtensilsCrossed, ListVideo, Clock, AlertTriangle, RefreshCw, Volume2,
} from 'lucide-react'
import { api, fmtDuration, timeAgo } from '../api'
import { useApp } from '../App'
import { uid } from '@shared/index.ts'
import { ScaledScene } from '@renderer/SceneRenderer.tsx'
import { getAssetUrl } from '../assets'
import { useLoad, Modal, Field, ErrorState, Spinner, EmptyState, PageHeader, StatusPill, ConfirmDialog, useToast } from '../ui'

function stripEntry(e: any) {
  const base: any = { id: e.id, durationMs: e.durationMs }
  if (e.type === 'image' || e.type === 'video') return { ...base, type: e.type, assetId: e.assetId }
  if (e.type === 'design') return { ...base, type: 'design', designVersionId: e.designVersionId }
  return { ...base, type: 'menu', menuVersionId: e.menuVersionId }
}

function menuPreviewScene(menu: any, orientation: string) {
  const portrait = orientation === 'portrait' || menu.orientation === 'portrait'
  const w = portrait ? 1080 : 1920, h = portrait ? 1920 : 1080
  return { schema: 'vf-scene/1', width: w, height: h, background: { type: 'color', color: '#0a1224' }, layers: [
    { id: 'title', type: 'text', x: 72, y: 56, w: w - 144, h: portrait ? 120 : 100, text: menu.title || menu.name, fontSize: portrait ? 64 : 72, fontFamily: 'Space Grotesk', fontWeight: 700, color: '#ffffff' },
    { id: 'm', type: 'menu', x: 60, y: portrait ? 220 : 190, w: w - 120, h: h - (portrait ? 300 : 260), menuVersionId: menu.menuVersionId, columns: portrait ? 1 : 2, showPrice: true, showDescription: true, accentColor: '#f5b942', color: '#ffffff', rowGap: 18, fontSize: 28 },
  ] }
}

// ---------------- List ----------------
export function PlaylistsPage() {
  const navigate = useNavigate()
  const toast = useToast()
  const { hasPerm, locationId } = useApp()
  const { data, error, loading, reload } = useLoad<any>(() => api('/playlists'), [])
  const [newOpen, setNewOpen] = useState(false)
  const [name, setName] = useState('')
  const [orientation, setOrientation] = useState('landscape')
  const [busy, setBusy] = useState(false)
  const create = async () => {
    if (!name.trim()) { toast.push({ tone: 'error', title: 'Give the playlist a name' }); return }
    setBusy(true)
    try { const r = await api('/playlists', { body: { name: name.trim(), orientation } }); navigate(`/playlists/${r.id}`) } catch (e: any) { toast.push({ tone: 'error', title: 'Could not create playlist', detail: e.message }) } finally { setBusy(false) }
  }
  void locationId
  return (
    <div className="stack-lg">
      <PageHeader title="Playlists" subtitle="Ordered sequences of media, designs and live menus. Publish an approved version to chosen screens."
        actions={<><button className="btn btn-ghost btn-sm" onClick={reload}><RefreshCw size={15} /> Refresh</button>{hasPerm('playlists.edit') ? <button className="btn btn-primary btn-sm" onClick={() => setNewOpen(true)}><Plus size={15} /> New playlist</button> : null}</>} />
      {error ? <ErrorState message={error} onRetry={reload} /> : null}
      {loading && !data ? <Spinner /> : null}
      {data && data.playlists.length === 0 ? <EmptyState icon={<ListVideo size={28} />} title="No playlists yet" text="A playlist is the loop that plays on a screen. Add images, videos, designs and dynamic menus with their own durations."
        action={hasPerm('playlists.edit') ? <button className="btn btn-primary" onClick={() => setNewOpen(true)}><Plus size={16} /> Create your first playlist</button> : undefined} /> : null}
      {data && data.playlists.length > 0 ? (
        <div className="playlist-grid">
          {data.playlists.map((p: any) => (
            <div key={p.id} className="card playlist-card">
              <div className="row between"><strong>{p.name}</strong><StatusPill tone={p.status === 'approved' ? 'success' : p.status === 'changes' ? 'info' : 'neutral'}>{p.status === 'approved' ? 'Published version' : p.status === 'changes' ? 'Unpublished changes' : 'Draft'}</StatusPill></div>
              <p className="muted small">{p.orientation} · {p.entryCount} item(s) · {p.totalDurationMs ? fmtDuration(p.totalDurationMs) : 'no duration yet'} · {p.targetCount} screen(s) as default</p>
              <div className="entry-chips">{p.entries.map((e: any) => <span key={e.id} className={`entry-chip chip-${e.type}`}>{e.type === 'image' ? <ImageIcon size={12} /> : e.type === 'video' ? <Film size={12} /> : e.type === 'design' ? <PenTool size={12} /> : <UtensilsCrossed size={12} />}{e.type}</span>)}{p.entryCount > 4 ? <span className="muted small">+{p.entryCount - 4} more</span> : null}</div>
              <div className="row-actions">
                <Link to={`/playlists/${p.id}`} className="btn btn-secondary btn-sm">{hasPerm('playlists.edit') ? 'Edit' : 'Open'}</Link>
                {hasPerm('playlists.edit') ? <button className="btn btn-ghost btn-sm" onClick={async () => { try { const r = await api(`/playlists/${p.id}/duplicate`, { body: {} }); toast.push({ tone: 'success', title: 'Playlist duplicated' }); reload(); navigate(`/playlists/${r.id}`) } catch (e: any) { toast.push({ tone: 'error', title: 'Duplicate failed', detail: e.message }) } }}><Copy size={13} /> Duplicate</button> : null}
                {hasPerm('playlists.edit') ? <button className="btn btn-ghost btn-sm" onClick={async () => { if (!confirm(`Archive "${p.name}"?`)) return; try { await api(`/playlists/${p.id}/archive`, { body: {} }); toast.push({ tone: 'success', title: 'Playlist archived' }); reload() } catch (e: any) { toast.push({ tone: 'error', title: 'Cannot archive playlist', detail: e.message }) } }}>Archive</button> : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {newOpen ? (
        <Modal title="New playlist" onClose={() => setNewOpen(false)} footer={<><button className="btn btn-ghost" onClick={() => setNewOpen(false)}>Cancel</button><button className="btn btn-primary" onClick={create} disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create playlist'}</button></>}>
          <div className="stack">
            <Field label="Playlist name" required><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Lunch Loop" autoFocus maxLength={160} /></Field>
            <Field label="Orientation" hint="Use the same orientation as the target screens for best fit."><select className="input" value={orientation} onChange={(e) => setOrientation(e.target.value)}><option value="landscape">Landscape 1920×1080</option><option value="portrait">Portrait 1080×1920</option></select></Field>
          </div>
        </Modal>
      ) : null}
    </div>
  )
}

// ---------------- Editor ----------------
export function PlaylistEditorPage() {
  const { id } = useParams()
  const { locationId, hasPerm, me } = useApp()
  const toast = useToast()
  const locQuery = locationId !== 'all' ? `?locationId=${encodeURIComponent(locationId)}` : ''
  const { data, error, loading, reload } = useLoad<any>(() => api(`/playlists/${id}${locQuery}`), [id, locationId])
  const { data: assetsData } = useLoad<any>(() => api('/assets'), [])
  const { data: designsData } = useLoad<any>(() => api('/designs'), [])
  const { data: menusData } = useLoad<any>(() => api('/menus'), [])
  const [entries, setEntries] = useState<any[]>([])
  const [name, setName] = useState('')
  const [orientation, setOrientation] = useState('landscape')
  const [transition, setTransition] = useState('cut')
  const [audioMode, setAudioMode] = useState('video_only')
  const [audioVolume, setAudioVolume] = useState(0.8)
  const [versionId, setVersionId] = useState('')
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [warnings, setWarnings] = useState<string[]>([])
  const [selectedIdx, setSelectedIdx] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [sourceTab, setSourceTab] = useState<'media' | 'designs' | 'menus'>('media')
  const [publishOpen, setPublishOpen] = useState(false)
  const [initFor, setInitFor] = useState('')
  const timerRef = useRef<any>(null)

  useEffect(() => {
    if (data && initFor !== data.draftVersionId + locationId) {
      setEntries(data.entries || []); setName(data.name); setOrientation(data.orientation)
      setTransition(data.transition || 'cut'); setAudioMode(data.audioPolicy?.mode || 'video_only'); setAudioVolume(data.audioPolicy?.volume ?? 0.8)
      setVersionId(data.draftVersionId); setWarnings(data.validationErrors || []); setDirty(false); setSelectedIdx(0); setPlaying(false)
      setInitFor(data.draftVersionId + locationId)
    }
  }, [data, initFor, locationId])

  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h)
  }, [dirty])

  const totalMs = useMemo(() => entries.reduce((s, e) => s + (Number(e.durationMs) || 0), 0), [entries])
  const current = entries[Math.min(selectedIdx, Math.max(0, entries.length - 1))] || null

  useEffect(() => {
    if (!playing || entries.length === 0) return
    const ms = Math.max(1000, Number(current?.durationMs) || 5000)
    timerRef.current = setTimeout(() => setSelectedIdx((i) => (i + 1) % entries.length), ms)
    return () => clearTimeout(timerRef.current)
  }, [playing, selectedIdx, entries, current?.durationMs])

  if (loading && !data) return <Spinner label="Loading playlist…" />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null
  const canEdit = hasPerm('playlists.edit')
  const readonly = !canEdit

  const mutate = (next: any[]) => { setEntries(next); setDirty(true) }
  const updateEntry = (idx: number, patch: any) => mutate(entries.map((e, i) => i === idx ? { ...e, ...patch } : e))
  const move = (idx: number, dir: number) => {
    const j = idx + dir
    if (j < 0 || j >= entries.length) return
    const next = [...entries]; [next[idx], next[j]] = [next[j], next[idx]]; mutate(next)
    if (selectedIdx === idx) setSelectedIdx(j)
  }
  const remove = (idx: number) => { mutate(entries.filter((_, i) => i !== idx)); setSelectedIdx((s) => Math.max(0, s > idx ? s - 1 : Math.min(s, entries.length - 2))) }
  const duplicate = (idx: number) => { const copy = { ...entries[idx], id: uid('e') }; const next = [...entries]; next.splice(idx + 1, 0, copy); mutate(next) }

  const addAsset = (a: any) => {
    if (a.kind === 'audio') { toast.push({ tone: 'info', title: 'Audio-only files are not sequential items', detail: 'Background music tracks are a separate playlist policy and are not enabled in this release.' }); return }
    const type = a.kind === 'video' ? 'video' : 'image'
    const entry = { id: uid('e'), type, assetId: a.id, durationMs: type === 'video' ? (a.durationMs || 10000) : 7000, asset: { id: a.id, name: a.name, mime: a.mime, previewUrl: a.previewUrl, width: a.width, height: a.height, durationMs: a.durationMs } }
    mutate([...entries, entry])
  }
  const addDesign = async (d: any) => {
    try {
      const full = await api(`/designs/${d.id}`)
      mutate([...entries, { id: uid('e'), type: 'design', designVersionId: d.draftVersionId, durationMs: 8000, scene: full.draftScene }])
    } catch (e: any) { toast.push({ tone: 'error', title: 'Could not load design', detail: e.message }) }
  }
  const addMenu = async (m: any) => {
    try {
      const p = await api(`/menus/versions/${m.draftVersionId}/preview${locQuery}`)
      mutate([...entries, { id: uid('e'), type: 'menu', menuVersionId: m.draftVersionId, durationMs: 12000, menu: p.data }])
    } catch (e: any) { toast.push({ tone: 'error', title: 'Could not load menu', detail: e.message }) }
  }

  const save = async (silent = false): Promise<any> => {
    if (readonly) { toast.push({ tone: 'error', title: 'You cannot edit playlists' }); return null }
    setSaving(true)
    try {
      const r = await api(`/playlists/${id}`, { method: 'PUT', body: { name, orientation, entries: entries.map(stripEntry), transition, audioPolicy: { mode: audioMode, volume: audioVolume } } })
      setVersionId(r.versionId); setWarnings(r.warnings || []); setDirty(false)
      if (!silent) toast.push({ tone: 'success', title: 'Draft saved', detail: (r.warnings || []).length ? `${r.warnings.length} warning(s) to review before publishing.` : 'Saving is not publishing. Use “Publish” to send it to screens.' })
      return r
    } catch (e: any) { toast.push({ tone: 'error', title: 'Save failed', detail: e.message }); return null }
    finally { setSaving(false) }
  }

  const openPublish = async () => {
    if (entries.length === 0) { toast.push({ tone: 'error', title: 'Playlist is empty', detail: 'Add at least one item before publishing.' }); return }
    const r = await save(true)
    if (r && (r.warnings || []).length === 0) setPublishOpen(true)
    else if (r) toast.push({ tone: 'error', title: 'Fix playlist warnings first', detail: r.warnings.join(' ') })
  }

  const renderEntry = (e: any, fit = 'contain') => {
    if (!e) return <div className="preview-fallback"><ListVideo size={30} /><span>Add items from the panel below</span></div>
    if (e.type === 'image') return e.asset ? <img src={e.asset.previewUrl} alt={e.asset.name} style={{ width: '100%', height: '100%', objectFit: fit as any }} /> : <div className="preview-fallback"><AlertTriangle size={24} /><span>Missing media</span></div>
    if (e.type === 'video') return e.asset ? <video key={e.id + playing} src={e.asset.previewUrl} style={{ width: '100%', height: '100%', objectFit: fit as any, background: '#000' }} controls={!playing} muted={audioMode === 'mute_all'} autoPlay={playing} playsInline onEnded={playing ? () => setSelectedIdx((i) => (i + 1) % entries.length) : undefined} /> : <div className="preview-fallback"><AlertTriangle size={24} /><span>Missing video</span></div>
    if (e.type === 'design') return e.scene ? <ScaledScene scene={e.scene as any} menus={Object.fromEntries(entries.filter((x) => x.menu).map((x) => [x.menu.menuVersionId, x.menu]))} getAssetUrl={getAssetUrl} /> : <div className="preview-fallback"><AlertTriangle size={24} /><span>Missing design</span></div>
    if (e.type === 'menu') return e.menu ? <ScaledScene scene={menuPreviewScene(e.menu, orientation) as any} menus={{ [e.menu.menuVersionId]: e.menu }} getAssetUrl={getAssetUrl} /> : <div className="preview-fallback"><AlertTriangle size={24} /><span>Missing menu</span></div>
    return null
  }
  const entryLabel = (e: any) => e.type === 'image' || e.type === 'video' ? (e.asset?.name || 'Media') : e.type === 'design' ? 'Design' : (e.menu?.title || e.menu?.name || 'Menu')
  const entryIcon = (type: string) => type === 'image' ? <ImageIcon size={14} /> : type === 'video' ? <Film size={14} /> : type === 'design' ? <PenTool size={14} /> : <UtensilsCrossed size={14} />
  const durationSec = (ms: number) => Math.max(1, Math.round(ms / 1000))
  const startOffset = (idx: number) => entries.slice(0, idx).reduce((s, e) => s + (Number(e.durationMs) || 0), 0)

  return (
    <div className="editor-page">
      <div className="editor-head">
        <Link to="/playlists" className="back-link"><ArrowLeft size={15} /> Playlists</Link>
        <div className="editor-title">
          <input className="title-input" value={name} onChange={(e) => { setName(e.target.value); setDirty(true) }} disabled={readonly} aria-label="Playlist name" maxLength={160} />
          <span className={`pill ${dirty ? 'pill-warning' : data.draftState === 'approved' ? 'pill-success' : 'pill-neutral'}`}>{dirty ? 'Unsaved changes' : data.draftState === 'approved' ? 'Published version' : 'Draft saved'}</span>
          <span className="muted small">{entries.length} item(s) · {totalMs ? fmtDuration(totalMs) : '0s'}</span>
        </div>
        <div className="editor-actions">
          <button className="btn btn-ghost btn-sm" onClick={() => save(false)} disabled={saving || readonly}><Save size={15} /> {saving ? 'Saving…' : 'Save draft'}</button>
          <button className="btn btn-primary btn-sm" onClick={openPublish} disabled={saving || readonly || entries.length === 0}><Rocket size={15} /> Publish…</button>
        </div>
      </div>
      {warnings.length > 0 ? <div className="banner banner-warn"><AlertTriangle size={16} /><div>{warnings.map((w, i) => <div key={i}>{w}</div>)}</div></div> : null}

      <div className="playlist-editor-body">
        <div className="playlist-main">
          <section className="card">
            <div className="playlist-preview-wrap">
              <div className={`playlist-preview ${orientation}`}>{renderEntry(current)}</div>
            </div>
            <div className="playlist-playbar">
              <button className="icon-btn" aria-label="Previous item" onClick={() => setSelectedIdx((i) => (i - 1 + entries.length) % Math.max(1, entries.length))} disabled={entries.length === 0}><SkipBack size={18} /></button>
              <button className="play-btn" aria-label={playing ? 'Pause preview' : 'Play preview'} onClick={() => setPlaying((p) => !p)} disabled={entries.length === 0}>{playing ? <Pause size={18} /> : <Play size={18} />}</button>
              <button className="icon-btn" aria-label="Next item" onClick={() => setSelectedIdx((i) => (i + 1) % Math.max(1, entries.length))} disabled={entries.length === 0}><SkipForward size={18} /></button>
              <div className="playbar-info"><strong>{current ? entryLabel(current) : 'No item selected'}</strong><small>{current ? `${current.type} · ${durationSec(current.durationMs)}s · position ${fmtDuration(startOffset(Math.min(selectedIdx, entries.length - 1)))} of ${fmtDuration(totalMs)}` : 'Preview uses the same renderer as the player'}</small></div>
              <span className="pill pill-neutral">Draft preview</span>
            </div>
            <div className="timeline-strip" role="list" aria-label="Timeline overview">
              {entries.map((e, i) => (
                <button key={e.id} role="listitem" className={`timeline-clip clip-${e.type} ${i === Math.min(selectedIdx, entries.length - 1) ? 'active' : ''}`} style={{ flexGrow: Math.max(1, durationSec(e.durationMs)) }} onClick={() => setSelectedIdx(i)} title={`${entryLabel(e)} · ${durationSec(e.durationMs)}s`}>
                  {entryIcon(e.type)}<span>{entryLabel(e)}</span><small>{durationSec(e.durationMs)}s</small>
                </button>
              ))}
              {entries.length === 0 ? <span className="muted small">Timeline is empty</span> : null}
            </div>
          </section>

          <section className="card">
            <div className="card-head"><div><h2>Timeline items</h2><p className="muted">Use arrows or buttons to reorder. Durations are rounded to seconds for display but stored in milliseconds.</p></div></div>
            {entries.length === 0 ? <p className="muted">Add media, designs or menus from the panel on the right.</p> : (
              <div className="timeline-list">
                {entries.map((e, i) => (
                  <div key={e.id} className={`timeline-row ${i === Math.min(selectedIdx, entries.length - 1) ? 'active' : ''}`}>
                    <button className="tl-select" onClick={() => setSelectedIdx(i)}>{entryIcon(e.type)}<span>{entryLabel(e)}</span><small className="muted">{e.type}</small></button>
                    <label className="tl-duration"><span className="muted small">Duration</span><input className="input input-sm" type="number" min={1} max={86400} value={durationSec(e.durationMs)} disabled={readonly} onChange={(ev) => updateEntry(i, { durationMs: Math.max(1, Number(ev.target.value) || 1) * 1000 })} /><span className="muted small">s</span></label>
                    {e.type === 'video' && e.asset?.durationMs ? <small className="muted">video is {durationSec(e.asset.durationMs)}s{Math.round(e.durationMs / 1000) > durationSec(e.asset.durationMs) ? ' · longer durations hold the last frame' : ''}</small> : null}
                    {!readonly ? (
                      <div className="tl-actions">
                        <button className="icon-mini" title="Move earlier" aria-label="Move earlier" disabled={i === 0} onClick={() => move(i, -1)}><ChevronUp size={15} /></button>
                        <button className="icon-mini" title="Move later" aria-label="Move later" disabled={i === entries.length - 1} onClick={() => move(i, 1)}><ChevronDown size={15} /></button>
                        <button className="icon-mini" title="Duplicate" aria-label="Duplicate item" onClick={() => duplicate(i)}><Copy size={14} /></button>
                        <button className="icon-mini danger" title="Remove from playlist" aria-label="Remove item" onClick={() => remove(i)}><Trash2 size={14} /></button>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
            <div className="playlist-settings-row">
              <label className="insp-field"><span>Transition</span><select className="input input-sm" value={transition} disabled={readonly} onChange={(e) => { setTransition(e.target.value); setDirty(true) }}><option value="cut">Cut (safe default)</option><option value="fade">Fade</option></select></label>
              <label className="insp-field"><span>Audio policy</span><select className="input input-sm" value={audioMode} disabled={readonly} onChange={(e) => { setAudioMode(e.target.value); setDirty(true) }}><option value="video_only">Video sound only</option><option value="mute_all">Mute all</option></select></label>
              <label className="insp-field"><span><Volume2 size={12} /> Volume</span><input className="input input-sm" type="range" min={0} max={1} step={0.05} value={audioVolume} disabled={readonly || audioMode === 'mute_all'} onChange={(e) => { setAudioVolume(Number(e.target.value)); setDirty(true) }} /></label>
            </div>
            <p className="muted small">Browsers may block autoplay with sound until a user gesture. Separate background music tracks are not enabled; audio policy applies to video items. Fade transitions degrade to cut if unsupported.</p>
          </section>
        </div>

        <aside className="card source-panel">
          <div className="card-head"><div><h2>Add content</h2><p className="muted">Reusable assets — no files are copied into the playlist.</p></div></div>
          <div className="tabs small-tabs" role="tablist">
            <button role="tab" aria-selected={sourceTab === 'media'} className={`tab ${sourceTab === 'media' ? 'active' : ''}`} onClick={() => setSourceTab('media')}>Media</button>
            <button role="tab" aria-selected={sourceTab === 'designs'} className={`tab ${sourceTab === 'designs' ? 'active' : ''}`} onClick={() => setSourceTab('designs')}>Designs</button>
            <button role="tab" aria-selected={sourceTab === 'menus'} className={`tab ${sourceTab === 'menus' ? 'active' : ''}`} onClick={() => setSourceTab('menus')}>Menus</button>
          </div>
          <div className="source-list">
            {sourceTab === 'media' ? (assetsData?.assets || []).map((a: any) => (
              <div key={a.id} className="source-row">
                <span className="source-ico">{a.kind === 'image' ? <ImageIcon size={16} /> : a.kind === 'video' ? <Film size={16} /> : <Volume2 size={16} />}</span>
                <div><strong>{a.name}</strong><small className="muted">{a.kind}{a.durationMs ? ` · ${durationSec(a.durationMs)}s` : ''}</small></div>
                <button className="btn btn-secondary btn-sm" disabled={readonly} onClick={() => addAsset(a)}><Plus size={14} /></button>
              </div>
            )) : sourceTab === 'designs' ? (designsData?.designs || []).map((d: any) => (
              <div key={d.id} className="source-row">
                <span className="source-ico"><PenTool size={16} /></span>
                <div><strong>{d.name}</strong><small className="muted">{d.orientation} · v{d.draftVersionNo}</small></div>
                <button className="btn btn-secondary btn-sm" disabled={readonly} onClick={() => addDesign(d)}><Plus size={14} /></button>
              </div>
            )) : (menusData?.menus || []).map((m: any) => (
              <div key={m.id} className="source-row">
                <span className="source-ico"><UtensilsCrossed size={16} /></span>
                <div><strong>{m.name}</strong><small className="muted">v{m.draftVersionNo} · {m.itemCount} items · {m.approved ? 'approved' : 'draft'}</small></div>
                <button className="btn btn-secondary btn-sm" disabled={readonly} onClick={() => addMenu(m)}><Plus size={14} /></button>
              </div>
            ))}
            {sourceTab === 'media' && (assetsData?.assets || []).length === 0 ? <p className="muted small">No media yet. <Link to="/media" className="link-btn">Open Media Library</Link>.</p> : null}
            {sourceTab === 'designs' && (designsData?.designs || []).length === 0 ? <p className="muted small">No designs yet. <Link to="/studio" className="link-btn">Open Design Studio</Link>.</p> : null}
            {sourceTab === 'menus' && (menusData?.menus || []).length === 0 ? <p className="muted small">No menus yet. <Link to="/menus/create" className="link-btn">Create Menu</Link>.</p> : null}
          </div>
          <div className="source-note">
            <Clock size={14} />
            <p className="muted small">Video items play from local cached files; protect playback by keeping files under the device’s storage limit. Designs and menus are rendered live from structured data on the player.</p>
          </div>
        </aside>
      </div>

      {publishOpen ? <PublishModal playlistId={id!} versionId={versionId} name={name} onClose={() => setPublishOpen(false)} onDone={() => { setPublishOpen(false); reload() }} /> : null}
      <button className="hidden-btn" onClick={() => reload()} aria-hidden="true" tabIndex={-1} />
      <span className="hidden-btn">{me.user.name}</span>
    </div>
  )
}

function PublishModal({ playlistId, versionId, name, onClose, onDone }: { playlistId: string; versionId: string; name: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const { locationId, hasPerm } = useApp()
  const { data, error, loading, reload } = useLoad<any>(() => api(`/screens${locationId !== 'all' ? `?locationId=${locationId}` : ''}`), [locationId])
  const [selected, setSelected] = useState<string[]>([])
  const [makeDefault, setMakeDefault] = useState(true)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<any>(null)
  const screens = data?.screens || []
  const publish = async () => {
    if (selected.length === 0) { toast.push({ tone: 'error', title: 'Select at least one screen' }); return }
    setBusy(true)
    try {
      const r = await api(`/playlists/${playlistId}/publish`, { body: { versionId, targetScreenIds: selected, makeDefault } })
      setResult(r)
      toast.push({ tone: r.status === 'published' ? 'success' : 'info', title: r.status === 'published' ? 'Release published' : 'Submitted for approval', detail: r.note })
      if (r.status === 'published') onDone()
    } catch (e: any) { toast.push({ tone: 'error', title: 'Publish failed', detail: e.message }) } finally { setBusy(false) }
  }
  const toggle = (sid: string) => setSelected((cur) => cur.includes(sid) ? cur.filter((x) => x !== sid) : [...cur, sid])
  void reload
  return (
    <Modal title={`Publish “${name}”`} onClose={onClose} footer={result ? <button className="btn btn-primary" onClick={onClose}>Close</button> : <>
      <button className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
      <button className="btn btn-primary" onClick={publish} disabled={busy || selected.length === 0}>{busy ? 'Working…' : hasPerm('playlists.publish') ? `Publish to ${selected.length} screen(s)` : `Submit for approval`}</button>
    </>}>
      {result ? (
        <div className="pair-success">
          <div className="pair-tick">{result.status === 'published' ? '✓' : '…'}</div>
          <p><strong>{result.status === 'published' ? `Release v${result.releaseVersion} published` : 'Waiting for approval'}</strong></p>
          <p>{result.note}</p>
          {result.status === 'published' ? <p className="muted">Publishing sets the desired release. Watch each screen’s delivery status in <Link to="/releases" className="link-btn" onClick={onClose}>Publish &amp; Releases</Link>.</p> : <p className="muted">You can track or withdraw it in <Link to="/approvals" className="link-btn" onClick={onClose}>Approvals</Link>. Screens keep their current content until an approver accepts.</p>}
        </div>
      ) : (
        <div className="stack">
          {error ? <ErrorState message={error} /> : null}
          {loading && !data ? <Spinner label="Loading screens…" /> : null}
          {screens.length === 0 && data ? <EmptyState icon={<Rocket size={24} />} title="No screens in scope" text="Pair a screen first, then publish the playlist to it." action={<Link to="/screens?add=1" className="btn btn-primary btn-sm" onClick={onClose}>Add a screen</Link>} /> : null}
          {screens.length > 0 ? (
            <>
              <div className="field-label">Target screens ({selected.length} selected)</div>
              <div className="screen-pick-list">
                {screens.map((s: any) => (
                  <label key={s.id} className="screen-pick-row">
                    <input type="checkbox" checked={selected.includes(s.id)} onChange={() => toggle(s.id)} />
                    <span className="pick-name"><strong>{s.name}</strong><small className="muted">{s.locationName} · {s.status.connection === 'online' ? 'Online' : s.status.connection === 'never_connected' ? 'Never connected' : 'Offline'}</small></span>
                    <StatusPill tone={s.status.connection === 'online' ? 'success' : s.status.connection === 'never_connected' ? 'neutral' : 'warning'}>{s.status.label}</StatusPill>
                  </label>
                ))}
              </div>
              <label className="check-line"><input type="checkbox" checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)} /> Make this the default playlist for the selected screens (plays outside schedule windows)</label>
              <div className={`banner ${hasPerm('playlists.publish') ? 'banner-info' : 'banner-warn'}`}>
                {hasPerm('playlists.publish')
                  ? <div>You can publish directly. A new release is compiled for each selected screen. Devices download and verify the files before activating; statuses update as they report back.</div>
                  : <div>Your role submits for approval. An owner or approver reviews the immutable version and exact targets. Nothing changes on screens until they approve.</div>}
              </div>
            </>
          ) : null}
        </div>
      )}
    </Modal>
  )
}
