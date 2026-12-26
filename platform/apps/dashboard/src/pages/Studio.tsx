import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft, Plus, Type, Square, Image as ImageIcon, UtensilsCrossed, Link2, Undo2, Redo2, Save, Eye, Trash2, Copy,
  EyeOff, Lock, Unlock, ArrowUp, ArrowDown, LayoutTemplate, PenTool, AlertTriangle, Sparkles,
} from 'lucide-react'
import { api, fmtDateTime, timeAgo } from '../api'
import { useApp } from '../App'
import { ScaledScene, SceneRenderer } from '@renderer/SceneRenderer.tsx'
import { getAssetUrl } from '../assets'
import { uid, FONT_STACKS, type Scene, type SceneLayer, type MenuData, type BindingField } from '@shared/index.ts'
import { useLoad, Modal, Field, ErrorState, Spinner, EmptyState, PageHeader, useToast } from '../ui'

// ---------------- Designs list ----------------
export function DesignsPage() {
  const navigate = useNavigate()
  const toast = useToast()
  const { hasPerm } = useApp()
  const { data, error, loading, reload } = useLoad<any>(() => api('/designs'), [])
  const [newOpen, setNewOpen] = useState(false)
  const [menuData, setMenuData] = useState<Record<string, MenuData>>({})

  return (
    <div className="stack-lg">
      <PageHeader title="Design Studio" subtitle="Create original slides and menu boards on a real canvas. Designs go live when a playlist that contains them is published."
        actions={<button className="btn btn-primary btn-sm" onClick={() => setNewOpen(true)} disabled={!hasPerm('designs.edit')}><Plus size={15} /> New design</button>} />
      {error ? <ErrorState message={error} onRetry={reload} /> : null}
      {loading && !data ? <Spinner /> : null}
      {data && data.designs.length === 0 ? (
        <EmptyState icon={<PenTool size={28} />} title="No designs yet" text="Start from a blank canvas or an original Velocity Forze template. Link a menu to show live items and prices." action={<button className="btn btn-primary" onClick={() => setNewOpen(true)}><Sparkles size={16} /> Create your first design</button>} />
      ) : null}
      {data && data.designs.length > 0 ? (
        <div className="design-grid">
          {data.designs.map((d: any) => (
            <div key={d.id} className="card design-card">
              <Link to={`/studio/${d.id}`} className="design-thumb">
                {d.draftScene ? <ScaledScene scene={d.draftScene} menus={menuData} getAssetUrl={getAssetUrl} background="#0b1220" /> : <div className="preview-fallback"><PenTool size={24} /></div>}
              </Link>
              <div className="design-info">
                <div className="row between"><strong>{d.name}</strong><span className={`pill ${d.status === 'approved' ? 'pill-success' : d.status === 'draft_changes' ? 'pill-info' : 'pill-neutral'}`}>{d.status === 'approved' ? 'Approved' : d.status === 'draft_changes' ? 'Draft changes' : 'Draft'}</span></div>
                <small className="muted">{d.orientation} · v{d.draftVersionNo || 1} · {d.author} · edited {timeAgo(d.updatedAt)}</small>
              </div>
              <div className="design-actions">
                <Link to={`/studio/${d.id}`} className="btn btn-secondary btn-sm">Edit</Link>
                <button className="btn btn-ghost btn-sm" onClick={async () => { try { const r = await api(`/designs/${d.id}/duplicate`, { body: {} }); toast.push({ tone: 'success', title: 'Design duplicated' }); reload(); navigate(`/studio/${r.id}`) } catch (e: any) { toast.push({ tone: 'error', title: 'Duplicate failed', detail: e.message }) } }}>Duplicate</button>
                <button className="btn btn-ghost btn-sm" onClick={async () => { if (!confirm(`Archive "${d.name}"?`)) return; try { await api(`/designs/${d.id}/archive`, { body: {} }); toast.push({ tone: 'success', title: 'Design archived' }); reload() } catch (e: any) { toast.push({ tone: 'error', title: 'Cannot archive design', detail: e.message }) } }}>Archive</button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {newOpen ? <NewDesignModal onClose={() => setNewOpen(false)} onCreated={(id) => navigate(`/studio/${id}`)} /> : null}
    </div>
  )
}

function NewDesignModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const toast = useToast()
  const { data } = useLoad<any>(() => api('/templates'), [])
  const [name, setName] = useState('')
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>('landscape')
  const [templateId, setTemplateId] = useState('')
  const [busy, setBusy] = useState(false)
  const templates = (data?.templates || []).filter((t: any) => t.orientation === orientation)
  const create = async () => {
    if (!name.trim()) { toast.push({ tone: 'error', title: 'Give the design a name' }); return }
    setBusy(true)
    try { const r = await api('/designs', { body: { name: name.trim(), orientation, templateId: templateId || undefined } }); onCreated(r.id) }
    catch (e: any) { toast.push({ tone: 'error', title: 'Could not create design', detail: e.message }) } finally { setBusy(false) }
  }
  return (
    <Modal title="New design" onClose={onClose} wide footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy || !name.trim()} onClick={create}>{busy ? 'Creating…' : 'Create design'}</button></>}>
      <div className="stack">
        <div className="form-row-2">
          <Field label="Design name" required><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Weekend Offers Board" autoFocus maxLength={160} /></Field>
          <Field label="Canvas">
            <div className="seg-control">
              <button className={orientation === 'landscape' ? 'active' : ''} onClick={() => { setOrientation('landscape'); setTemplateId('') }}>Landscape 1920×1080</button>
              <button className={orientation === 'portrait' ? 'active' : ''} onClick={() => { setOrientation('portrait'); setTemplateId('') }}>Portrait 1080×1920</button>
            </div>
          </Field>
        </div>
        <div>
          <div className="field-label">Start from</div>
          <div className="template-grid">
            <button className={`template-card ${templateId === '' ? 'active' : ''}`} onClick={() => setTemplateId('')}>
              <div className="template-blank">Blank canvas</div>
              <strong>Blank</strong><small>Solid room for your own layout</small>
            </button>
            {templates.map((t: any) => (
              <button key={t.id} className={`template-card ${templateId === t.id ? 'active' : ''}`} onClick={() => setTemplateId(t.id)}>
                <div className="template-thumb"><SceneRenderer scene={t.preview} menus={{}} /></div>
                <strong>{t.title}</strong><small>{t.description}</small>
              </button>
            ))}
          </div>
        </div>
        <p className="muted small">Templates are original Velocity Forze layouts with placeholder text. Replace the text and link your menu before publishing.</p>
      </div>
    </Modal>
  )
}

// ---------------- Design editor ----------------
type HistoryState = { past: Scene[]; present: Scene; future: Scene[] }

export function DesignEditorPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const { locationId, hasPerm } = useApp()
  const { data, error, loading, reload } = useLoad<any>(() => api(`/designs/${id}`), [id])
  const { data: assetsData } = useLoad<any>(() => api('/assets?kind=image'), [])
  const { data: menusData } = useLoad<any>(() => api('/menus'), [])
  const [hist, setHist] = useState<HistoryState | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [name, setName] = useState('')
  const [warnings, setWarnings] = useState<string[]>([])
  const [previewOpen, setPreviewOpen] = useState(false)
  const [picker, setPicker] = useState<null | 'image' | 'menu' | 'binding'>(null)
  const [menus, setMenus] = useState<Record<string, MenuData>>({})
  const [scale, setScale] = useState(0.4)
  const canvasWrapRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<any>(null)
  const menusRef = useRef<Record<string, MenuData>>({})
  menusRef.current = menus

  useEffect(() => {
    if (data && !hist) {
      setHist({ past: [], present: data.draftScene, future: [] })
      setName(data.name)
    }
  }, [data, hist])

  const ensureMenu = useCallback(async (versionId: string) => {
    if (!versionId || menusRef.current[versionId]) return
    try {
      const loc = locationId !== 'all' ? `?locationId=${encodeURIComponent(locationId)}` : ''
      const r = await api(`/menus/versions/${versionId}/preview${loc}`)
      setMenus((cur) => ({ ...cur, [versionId]: r.data }))
    } catch { /* missing menu stays unlinked */ }
  }, [locationId])

  useEffect(() => {
    if (!hist) return
    for (const l of hist.present.layers) {
      if (l.type === 'menu' && l.menuVersionId) ensureMenu(l.menuVersionId)
      if (l.type === 'text' && l.binding?.menuVersionId) ensureMenu(l.binding.menuVersionId)
    }
  }, [hist, ensureMenu])

  useEffect(() => {
    const el = canvasWrapRef.current
    if (!el || !hist) return
    const update = () => {
      const w = el.clientWidth - 48
      setScale(Math.max(0.1, Math.min(1, w / hist.present.width)))
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [hist?.present.width, loading])

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [dirty])

  const scene = hist?.present
  const selected = scene?.layers.find((l) => l.id === selectedId) || null

  const commit = useCallback((updater: (s: Scene) => Scene) => {
    setHist((h) => h ? { past: [...h.past.slice(-49), h.present], present: updater(h.present), future: [] } : h)
    setDirty(true)
  }, [])
  const live = useCallback((updater: (s: Scene) => Scene) => {
    setHist((h) => h ? { ...h, present: updater(h.present) } : h)
    setDirty(true)
  }, [])
  const undo = useCallback(() => {
    setHist((h) => {
      if (!h || h.past.length === 0) return h
      const prev = h.past[h.past.length - 1]
      return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future] }
    })
    setDirty(true)
  }, [])
  const redo = useCallback(() => {
    setHist((h) => {
      if (!h || h.future.length === 0) return h
      return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) }
    })
    setDirty(true)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo() }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo() }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) { e.preventDefault(); commit((s) => ({ ...s, layers: s.layers.filter((l) => l.id !== selectedId) })); setSelectedId(null) }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && selectedId) {
        e.preventDefault()
        const src = scene?.layers.find((l) => l.id === selectedId)
        if (src) { const copy = { ...src, id: uid(), x: src.x + 24, y: src.y + 24 }; commit((s) => ({ ...s, layers: [...s.layers, copy] })); setSelectedId(copy.id) }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedId, scene, commit, undo, redo])

  if (loading && !data) return <Spinner label="Loading design…" />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data || !hist || !scene) return null

  const updateLayer = (layerId: string, patch: Partial<SceneLayer>, history = true) => {
    const fn = (s: Scene) => ({ ...s, layers: s.layers.map((l) => l.id === layerId ? { ...l, ...patch } as SceneLayer : l) })
    if (history) commit(fn); else live(fn)
  }
  const addLayer = (layer: SceneLayer) => { commit((s) => ({ ...s, layers: [...s.layers, layer] })); setSelectedId(layer.id) }

  const addText = (heading: boolean) => addLayer({ id: uid('t'), type: 'text', name: heading ? 'Heading' : 'Text', x: 120, y: 140 + scene.layers.length * 20, w: heading ? 1000 : 760, h: heading ? 130 : 80, text: heading ? 'Your headline here' : 'Add your text', fontSize: heading ? 84 : 44, fontFamily: heading ? 'Space Grotesk' : 'Inter', fontWeight: heading ? 700 : 500, color: '#ffffff', align: 'left', valign: 'middle', lineHeight: 1.15, binding: null })
  const addShape = () => addLayer({ id: uid('s'), type: 'shape', name: 'Shape', x: 140, y: 140, w: 360, h: 14, fill: '#f5b942', radius: 8 })

  const startDrag = (e: React.PointerEvent, layer: SceneLayer, mode: 'move' | 'resize') => {
    e.stopPropagation()
    if (layer.locked) return
    setSelectedId(layer.id)
    dragRef.current = { id: layer.id, mode, startX: e.clientX, startY: e.clientY, origX: layer.x, origY: layer.y, origW: layer.w, origH: layer.h, moved: false }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current
    if (!d) return
    const dx = (e.clientX - d.startX) / scale
    const dy = (e.clientY - d.startY) / scale
    if (Math.abs(dx) + Math.abs(dy) > 1) d.moved = true
    if (d.mode === 'move') {
      live((s) => ({ ...s, layers: s.layers.map((l) => l.id === d.id ? { ...l, x: Math.round(Math.max(-l.w + 20, d.origX + dx)), y: Math.round(Math.max(-l.h + 20, d.origY + dy)) } : l) }))
    } else {
      live((s) => ({ ...s, layers: s.layers.map((l) => l.id === d.id ? { ...l, w: Math.round(Math.max(24, d.origW + dx)), h: Math.round(Math.max(24, d.origH + dy)) } : l) }))
    }
  }
  const endDrag = () => {
    const d = dragRef.current
    if (!d) return
    dragRef.current = null
    if (d.moved) {
      // Snapshot the final live scene into history by pushing current state.
      setHist((h) => {
        if (!h) return h
        const finalScene = h.present
        return { past: [...h.past.slice(-49), { ...finalScene, layers: finalScene.layers.map((l) => l.id === d.id ? { ...l, x: d.origX, y: d.origY, w: d.origW, h: d.origH } : l) }], present: finalScene, future: [] }
      })
    }
  }

  const save = async (): Promise<boolean> => {
    if (!hasPerm('designs.edit')) { toast.push({ tone: 'error', title: 'You cannot edit designs' }); return false }
    setSaving(true)
    try {
      const r = await api(`/designs/${id}/draft`, { method: 'PUT', body: { scene, name } })
      setDirty(false); setWarnings(r.warnings || [])
      toast.push({ tone: 'success', title: 'Draft saved', detail: (r.warnings || []).length ? `${r.warnings.length} warning(s) to review.` : 'Saved to the server. Saving is not publishing.' })
      return true
    } catch (e: any) { toast.push({ tone: 'error', title: 'Save failed', detail: e.message }); return false }
    finally { setSaving(false) }
  }

  const images = assetsData?.assets || []
  const menuList = menusData?.menus || []

  const layerIcon = (l: SceneLayer) => l.type === 'text' ? <Type size={14} /> : l.type === 'shape' ? <Square size={14} /> : l.type === 'image' ? <ImageIcon size={14} /> : <UtensilsCrossed size={14} />

  return (
    <div className="editor-page">
      <div className="editor-head">
        <Link to="/studio" className="back-link"><ArrowLeft size={15} /> Designs</Link>
        <div className="editor-title">
          <input className="title-input" value={name} onChange={(e) => { setName(e.target.value); setDirty(true) }} disabled={!hasPerm('designs.edit')} aria-label="Design name" maxLength={160} />
          <span className={`pill ${dirty ? 'pill-warning' : data.draftState === 'approved' ? 'pill-success' : 'pill-neutral'}`}>{dirty ? 'Unsaved changes' : data.draftState === 'approved' ? 'Approved version' : 'Draft saved'}</span>
          <span className="muted small">{data.orientation} · {scene.width}×{scene.height}</span>
        </div>
        <div className="editor-actions">
          <button className="icon-btn" title="Undo (Ctrl+Z)" aria-label="Undo" onClick={undo} disabled={hist.past.length === 0}><Undo2 size={17} /></button>
          <button className="icon-btn" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" onClick={redo} disabled={hist.future.length === 0}><Redo2 size={17} /></button>
          <button className="btn btn-ghost btn-sm" onClick={() => setPreviewOpen(true)}><Eye size={15} /> Preview</button>
          <button className="btn btn-primary btn-sm" onClick={save} disabled={saving || !hasPerm('designs.edit')}><Save size={15} /> {saving ? 'Saving…' : 'Save draft'}</button>
        </div>
      </div>
      {(warnings.length > 0) ? <div className="banner banner-warn"><AlertTriangle size={16} /><div>{warnings.map((w, i) => <div key={i}>{w}</div>)}</div></div> : null}

      <div className="editor-body">
        <aside className="editor-dock" aria-label="Tools">
          <div className="dock-title">Add</div>
          <button className="dock-btn" onClick={() => addText(true)}><Type size={16} /> Heading</button>
          <button className="dock-btn" onClick={() => addText(false)}><Type size={16} /> Text</button>
          <button className="dock-btn" onClick={addShape}><Square size={16} /> Shape</button>
          <button className="dock-btn" onClick={() => setPicker('image')}><ImageIcon size={16} /> Image</button>
          <button className="dock-btn" onClick={() => setPicker('menu')}><UtensilsCrossed size={16} /> Menu block</button>
          <button className="dock-btn" onClick={() => setPicker('binding')}><Link2 size={16} /> Bound product field</button>
          <div className="dock-title">Background</div>
          <label className="dock-field"><span>Colour</span><input type="color" value={scene.background.color} onChange={(e) => { const v = e.target.value; commit((s) => ({ ...s, background: { ...s.background, color: v } })) }} /></label>
          {scene.background.type === 'gradient' ? <label className="dock-field"><span>Second colour</span><input type="color" value={scene.background.color2 || '#182a4d'} onChange={(e) => { const v = e.target.value; commit((s) => ({ ...s, background: { ...s.background, color2: v } })) }} /></label> : null}
          <label className="dock-field"><span>Style</span><select value={scene.background.type} onChange={(e) => { const v = e.target.value as any; commit((s) => ({ ...s, background: { ...s.background, type: v } })) }}><option value="gradient">Gradient</option><option value="color">Solid</option></select></label>
          <div className="dock-title">Layers</div>
          <div className="layers-list">
            {[...scene.layers].reverse().map((l) => (
              <div key={l.id} className={`layer-row ${selectedId === l.id ? 'active' : ''}`}>
                <button className="layer-main" onClick={() => setSelectedId(l.id)} title={l.name || l.type}>{layerIcon(l)}<span>{l.name || (l.type === 'text' ? (l.text || 'Text').slice(0, 22) : l.type)}</span></button>
                <button className="icon-mini" title={l.hidden ? 'Show layer' : 'Hide layer'} aria-label={l.hidden ? 'Show layer' : 'Hide layer'} onClick={() => updateLayer(l.id, { hidden: !l.hidden })}>{l.hidden ? <EyeOff size={13} /> : <Eye size={13} />}</button>
                <button className="icon-mini" title={l.locked ? 'Unlock layer' : 'Lock layer'} aria-label={l.locked ? 'Unlock layer' : 'Lock layer'} onClick={() => updateLayer(l.id, { locked: !l.locked })}>{l.locked ? <Lock size={13} /> : <Unlock size={13} />}</button>
              </div>
            ))}
            {scene.layers.length === 0 ? <p className="muted small">No layers yet. Add text, an image or a menu block.</p> : null}
          </div>
        </aside>

        <div className="editor-canvas-col">
          <div className="canvas-wrap" ref={canvasWrapRef} onPointerDown={() => setSelectedId(null)} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}>
            <div className="canvas-stage" style={{ width: scene.width * scale, height: scene.height * scale }}>
              <div style={{ width: scene.width, height: scene.height, transform: `scale(${scale})`, transformOrigin: 'top left', position: 'relative', pointerEvents: 'none' }}>
                <SceneRenderer scene={{ ...scene, layers: scene.layers.map((l) => ({ ...l, hidden: false })) }} menus={menus} getAssetUrl={getAssetUrl} />
                {/* Interactive overlay */}
                <div style={{ position: 'absolute', inset: 0, pointerEvents: 'auto' }}>
                  <div className="safe-guide" style={{ inset: '5%' }} aria-hidden="true" />
                  {scene.layers.filter((l) => !l.hidden).map((l) => (
                    <div key={l.id}
                      onPointerDown={(e) => startDrag(e, l, 'move')}
                      style={{ position: 'absolute', left: l.x, top: l.y, width: l.w, height: l.h, cursor: l.locked ? 'not-allowed' : 'move', transform: l.rotation ? `rotate(${l.rotation}deg)` : undefined }}
                      className={selectedId === l.id ? 'sel-box' : 'hit-box'}>
                      {selectedId === l.id ? <div className="resize-handle" onPointerDown={(e) => startDrag(e, l, 'resize')} title="Resize" /> : null}
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <p className="muted small canvas-hint">Drag to move · drag the corner handle to resize · Ctrl+Z undo · Ctrl+D duplicate · Delete removes. Dashed line is the 5% safe margin.</p>
          </div>
        </div>

        <aside className="editor-inspector" aria-label="Properties">
          {selected ? (
            <Inspector
              key={selected.id} layer={selected} scene={scene} menus={menus} menuList={menuList} images={images}
              onChange={(patch, history) => updateLayer(selected.id, patch, history)}
              onDuplicate={() => { const copy = { ...selected, id: uid(), x: selected.x + 24, y: selected.y + 24 }; commit((s) => ({ ...s, layers: [...s.layers, copy] })); setSelectedId(copy.id) }}
              onDelete={() => { commit((s) => ({ ...s, layers: s.layers.filter((l) => l.id !== selected.id) })); setSelectedId(null) }}
              onMove={(dir) => { commit((s) => { const i = s.layers.findIndex((l) => l.id === selected.id); const j = i + dir; if (i < 0 || j < 0 || j >= s.layers.length) return s; const layers = [...s.layers]; [layers[i], layers[j]] = [layers[j], layers[i]]; return { ...s, layers } }) }}
              onEnsureMenu={ensureMenu}
            />
          ) : (
            <div className="inspector-empty">
              <h3>Properties</h3>
              <p className="muted">Select a layer on the canvas or in the Layers list to edit it. Nothing is published from here — save the draft, then add the design to a playlist and publish the playlist.</p>
            </div>
          )}
        </aside>
      </div>

      {previewOpen ? (
        <div className="preview-overlay" role="dialog" aria-label="Design preview">
          <div className="preview-overlay-head"><strong>{name} · preview</strong><button className="btn btn-ghost btn-sm" onClick={() => setPreviewOpen(false)}>Close preview</button></div>
          <div className="preview-overlay-stage"><ScaledScene scene={scene} menus={menus} getAssetUrl={getAssetUrl} /></div>
          <p className="muted">Preview uses the same renderer as the player. If an item shows “Unavailable”, that is the live menu state.</p>
        </div>
      ) : null}

      {picker === 'image' ? (
        <Modal title="Choose an image" onClose={() => setPicker(null)} wide>
          {images.length === 0 ? <EmptyState icon={<ImageIcon size={26} />} title="No images in the library" text="Upload images in Media Library first." action={<button className="btn btn-primary btn-sm" onClick={() => { setPicker(null); navigate('/media') }}>Open Media Library</button>} /> : (
            <div className="media-pick-grid">
              {images.map((a: any) => <button key={a.id} className="media-pick" onClick={() => { addLayer({ id: uid('i'), type: 'image', name: a.name, x: 160, y: 160, w: 640, h: 400, assetId: a.id, fit: 'cover', radius: 18 }); setPicker(null) }}><img src={a.previewUrl} alt={a.name} /><span>{a.name}</span></button>)}
            </div>
          )}
        </Modal>
      ) : null}
      {picker === 'menu' || picker === 'binding' ? (
        <Modal title={picker === 'menu' ? 'Choose a menu block' : 'Choose a product field to bind'} onClose={() => setPicker(null)}>
          {menuList.length === 0 ? <EmptyState icon={<UtensilsCrossed size={26} />} title="No menus yet" text="Create a menu in Dynamic Menu → Create Menu first." action={<button className="btn btn-primary btn-sm" onClick={() => navigate('/menus/create')}>Create Menu</button>} /> : (
            <div className="stack">
              {menuList.map((m: any) => (
                <div key={m.id} className="pick-row">
                  <div><strong>{m.name}</strong><small className="muted">v{m.draftVersionNo} · {m.itemCount} item(s) · {m.approved ? 'Approved' : 'Draft'}</small></div>
                  {picker === 'menu' ? <button className="btn btn-primary btn-sm" onClick={() => { ensureMenu(m.draftVersionId); addLayer({ id: uid('m'), type: 'menu', name: `${m.name} block`, x: scene.width === 1080 ? 64 : 96, y: scene.width === 1080 ? 280 : 300, w: scene.width - (scene.width === 1080 ? 128 : 192), h: scene.height - (scene.width === 1080 ? 380 : 380), menuVersionId: m.draftVersionId, columns: 2, showDescription: true, showImage: false, showPrice: true, accentColor: '#f5b942', rowGap: 20, color: '#ffffff' }); setPicker(null) }}>Add block</button>
                    : <button className="btn btn-primary btn-sm" onClick={() => { ensureMenu(m.draftVersionId); addLayer({ id: uid('t'), type: 'text', name: 'Bound price', x: scene.width - 420, y: 70, w: 330, h: 90, text: 'Price', fontSize: 56, fontFamily: 'Inter', fontWeight: 700, color: '#f5b942', align: 'right', valign: 'middle', binding: { menuVersionId: m.draftVersionId, itemId: '', field: 'price' } }); setPicker(null) }}>Add bound field</button>}
                </div>
              ))}
            </div>
          )}
          <p className="muted small">Only explicitly bound layers update when menu data changes. Text or photos you upload never change automatically.</p>
        </Modal>
      ) : null}
    </div>
  )
}

function Inspector({ layer, scene, menus, menuList, images, onChange, onDuplicate, onDelete, onMove, onEnsureMenu }: {
  layer: SceneLayer; scene: Scene; menus: Record<string, MenuData>; menuList: any[]; images: any[]
  onChange: (patch: Partial<SceneLayer>, history?: boolean) => void; onDuplicate: () => void; onDelete: () => void; onMove: (dir: number) => void; onEnsureMenu: (v: string) => void
}) {
  const num = (key: keyof SceneLayer, label: string, min?: number, max?: number) => (
    <label className="insp-field"><span>{label}</span><input className="input input-sm" type="number" value={Number((layer as any)[key] ?? 0)} min={min} max={max} onChange={(e) => onChange({ [key]: Math.round(Number(e.target.value) || 0) } as any, false)} onBlur={(e) => onChange({ [key]: Math.round(Number(e.target.value) || 0) } as any, true)} /></label>
  )
  const boundMenu = layer.binding ? menus[layer.binding.menuVersionId] : null
  const blockMenu = layer.type === 'menu' && layer.menuVersionId ? menus[layer.menuVersionId] : null
  return (
    <div className="inspector">
      <div className="insp-head"><h3>{layer.type === 'text' ? 'Text' : layer.type === 'shape' ? 'Shape' : layer.type === 'image' ? 'Image' : 'Menu block'}</h3><div className="row"><button className="icon-mini" title="Duplicate" onClick={onDuplicate}><Copy size={14} /></button><button className="icon-mini" title="Delete" onClick={onDelete}><Trash2 size={14} /></button></div></div>
      <div className="insp-section">
        <div className="insp-grid-2">{num('x', 'X')}{num('y', 'Y')}{num('w', 'Width', 1)}{num('h', 'Height', 1)}</div>
        <div className="insp-grid-2">
          <label className="insp-field"><span>Opacity</span><input className="input input-sm" type="range" min={0.1} max={1} step={0.05} value={layer.opacity ?? 1} onChange={(e) => onChange({ opacity: Number(e.target.value) }, false)} onPointerUp={() => onChange({}, true)} /></label>
          <label className="insp-field"><span>Rotation °</span><input className="input input-sm" type="number" value={layer.rotation ?? 0} min={-180} max={180} onChange={(e) => onChange({ rotation: Number(e.target.value) || 0 } as any, false)} onBlur={(e) => onChange({ rotation: Number(e.target.value) || 0 } as any, true)} /></label>
        </div>
        <div className="row">
          <button className="btn btn-ghost btn-sm" onClick={() => onMove(1)}><ArrowUp size={14} /> Forward</button>
          <button className="btn btn-ghost btn-sm" onClick={() => onMove(-1)}><ArrowDown size={14} /> Backward</button>
        </div>
      </div>

      {layer.type === 'text' ? (
        <div className="insp-section">
          <h4>Content</h4>
          {layer.binding ? (
            <>
              <div className="linked-tag"><Link2 size={13} /> Linked to live menu data</div>
              <label className="insp-field"><span>Menu</span><select className="input input-sm" value={layer.binding.menuVersionId} onChange={(e) => { const v = e.target.value; onEnsureMenu(v); onChange({ binding: { ...layer.binding!, menuVersionId: v, itemId: '' } }) }}>{menuList.map((m) => <option key={m.draftVersionId} value={m.draftVersionId}>{m.name} (v{m.draftVersionNo})</option>)}</select></label>
              <label className="insp-field"><span>Product</span><select className="input input-sm" value={layer.binding.itemId} onChange={(e) => onChange({ binding: { ...layer.binding!, itemId: e.target.value } })}><option value="">Select a product…</option>{(boundMenu?.items || []).map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}</select></label>
              <label className="insp-field"><span>Field</span><select className="input input-sm" value={layer.binding.field} onChange={(e) => onChange({ binding: { ...layer.binding!, field: e.target.value as BindingField } })}><option value="name">Product name</option><option value="price">Price</option><option value="name_price">Name and price</option><option value="availability">Availability label</option></select></label>
              <button className="link-btn" onClick={() => onChange({ binding: null })}>Unlink and use static text</button>
              <p className="muted small">Changes to the linked product’s price or availability update this layer automatically. Unavailable items show the label and strike-through.</p>
            </>
          ) : (
            <>
              <textarea className="input" rows={3} value={layer.text || ''} onChange={(e) => onChange({ text: e.target.value }, false)} onBlur={(e) => onChange({ text: e.target.value }, true)} aria-label="Text content" />
              <p className="muted small">Static text is not linked to menu data. Use “Bound product field” for live prices.</p>
            </>
          )}
          <div className="insp-grid-2">
            <label className="insp-field"><span>Font</span><select className="input input-sm" value={layer.fontFamily || 'Inter'} onChange={(e) => onChange({ fontFamily: e.target.value })}>{Object.keys(FONT_STACKS).map((f) => <option key={f}>{f}</option>)}</select></label>
            <label className="insp-field"><span>Size (px)</span><input className="input input-sm" type="number" min={12} max={400} value={layer.fontSize || 48} onChange={(e) => onChange({ fontSize: Number(e.target.value) || 48 }, false)} onBlur={(e) => onChange({ fontSize: Number(e.target.value) || 48 }, true)} /></label>
            <label className="insp-field"><span>Weight</span><select className="input input-sm" value={layer.fontWeight || 400} onChange={(e) => onChange({ fontWeight: Number(e.target.value) })}><option value={400}>Regular</option><option value={500}>Medium</option><option value={600}>Semi-bold</option><option value={700}>Bold</option></select></label>
            <label className="insp-field"><span>Colour</span><input type="color" value={layer.color || '#ffffff'} onChange={(e) => onChange({ color: e.target.value }, false)} onBlur={(e) => onChange({ color: e.target.value }, true)} /></label>
            <label className="insp-field"><span>Align</span><select className="input input-sm" value={layer.align || 'left'} onChange={(e) => onChange({ align: e.target.value as any })}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></label>
            <label className="insp-field"><span>Vertical</span><select className="input input-sm" value={layer.valign || 'top'} onChange={(e) => onChange({ valign: e.target.value as any })}><option value="top">Top</option><option value="middle">Middle</option><option value="bottom">Bottom</option></select></label>
            <label className="insp-field"><span>Line height</span><input className="input input-sm" type="number" step={0.05} min={0.8} max={2} value={layer.lineHeight ?? 1.15} onChange={(e) => onChange({ lineHeight: Number(e.target.value) || 1.15 }, false)} onBlur={(e) => onChange({ lineHeight: Number(e.target.value) || 1.15 }, true)} /></label>
          </div>
        </div>
      ) : null}

      {layer.type === 'shape' ? (
        <div className="insp-section">
          <h4>Shape</h4>
          <div className="insp-grid-2">
            <label className="insp-field"><span>Fill</span><input type="color" value={layer.fill || '#f5b942'} onChange={(e) => onChange({ fill: e.target.value }, false)} onBlur={(e) => onChange({ fill: e.target.value }, true)} /></label>
            <label className="insp-field"><span>Corner radius</span><input className="input input-sm" type="number" min={0} value={layer.radius ?? 0} onChange={(e) => onChange({ radius: Number(e.target.value) || 0 } as any, false)} onBlur={(e) => onChange({ radius: Number(e.target.value) || 0 } as any, true)} /></label>
          </div>
        </div>
      ) : null}

      {layer.type === 'image' ? (
        <div className="insp-section">
          <h4>Image</h4>
          <label className="insp-field"><span>Asset</span><select className="input input-sm" value={layer.assetId || ''} onChange={(e) => onChange({ assetId: e.target.value })}><option value="">Select image…</option>{images.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
          <label className="insp-field"><span>Fit</span><select className="input input-sm" value={layer.fit || 'cover'} onChange={(e) => onChange({ fit: e.target.value as any })}><option value="cover">Cover (fill, crop)</option><option value="contain">Contain (letterbox)</option><option value="fill">Stretch to fill</option></select></label>
          <label className="insp-field"><span>Corner radius</span><input className="input input-sm" type="number" min={0} value={layer.radius ?? 0} onChange={(e) => onChange({ radius: Number(e.target.value) || 0 } as any, false)} onBlur={(e) => onChange({ radius: Number(e.target.value) || 0 } as any, true)} /></label>
        </div>
      ) : null}

      {layer.type === 'menu' ? (
        <div className="insp-section">
          <h4>Live menu block</h4>
          <div className="linked-tag"><Link2 size={13} /> Linked · updates with menu data</div>
          <label className="insp-field"><span>Menu</span><select className="input input-sm" value={layer.menuVersionId || ''} onChange={(e) => { const v = e.target.value; onEnsureMenu(v); onChange({ menuVersionId: v }) }}><option value="">Select menu…</option>{menuList.map((m) => <option key={m.draftVersionId} value={m.draftVersionId}>{m.name} (v{m.draftVersionNo})</option>)}</select></label>
          {!blockMenu && layer.menuVersionId ? <p className="muted small">Loading menu data…</p> : null}
          <div className="insp-grid-2">
            <label className="insp-field"><span>Columns</span><select className="input input-sm" value={layer.columns || 1} onChange={(e) => onChange({ columns: Number(e.target.value) })}><option value={1}>1</option><option value={2}>2</option><option value={3}>3</option></select></label>
            <label className="insp-field"><span>Price colour</span><input type="color" value={layer.accentColor || '#f5b942'} onChange={(e) => onChange({ accentColor: e.target.value }, false)} onBlur={(e) => onChange({ accentColor: e.target.value }, true)} /></label>
            <label className="insp-field"><span>Base font size</span><input className="input input-sm" type="number" min={16} max={80} value={layer.fontSize || 30} onChange={(e) => onChange({ fontSize: Number(e.target.value) || 30 }, false)} onBlur={(e) => onChange({ fontSize: Number(e.target.value) || 30 }, true)} /></label>
            <label className="insp-field"><span>Row gap</span><input className="input input-sm" type="number" min={4} max={80} value={layer.rowGap ?? 18} onChange={(e) => onChange({ rowGap: Number(e.target.value) || 18 }, false)} onBlur={(e) => onChange({ rowGap: Number(e.target.value) || 18 }, true)} /></label>
            <label className="insp-field"><span>Text colour</span><input type="color" value={layer.color || '#ffffff'} onChange={(e) => onChange({ color: e.target.value }, false)} onBlur={(e) => onChange({ color: e.target.value }, true)} /></label>
            <label className="insp-field"><span>Title (optional)</span><input className="input input-sm" value={layer.title || ''} onChange={(e) => onChange({ title: e.target.value }, false)} onBlur={(e) => onChange({ title: e.target.value }, true)} maxLength={60} /></label>
          </div>
          <div className="check-row">
            <label><input type="checkbox" checked={layer.showPrice !== false} onChange={(e) => onChange({ showPrice: e.target.checked })} /> Prices</label>
            <label><input type="checkbox" checked={!!layer.showDescription} onChange={(e) => onChange({ showDescription: e.target.checked })} /> Descriptions</label>
            <label><input type="checkbox" checked={!!layer.showImage} onChange={(e) => onChange({ showImage: e.target.checked })} /> Photos</label>
          </div>
          <p className="muted small">Unavailable products follow the menu’s policy (strike-through, dim or hide). Their state is never simulated here.</p>
        </div>
      ) : null}
    </div>
  )
}

