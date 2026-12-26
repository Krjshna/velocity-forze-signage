import React, { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Plus, Search, UtensilsCrossed, Pencil, IndianRupee, History, Zap, CheckCircle2, ChefHat, Copy, Rocket, Archive, RefreshCw, Image as ImageIcon } from 'lucide-react'
import { api, fmtDateTime, timeAgo } from '../api'
import { useApp } from '../App'
import { formatMoney, parsePriceInput, minorToInput } from '@shared/index.ts'
import { ScaledScene } from '@renderer/SceneRenderer.tsx'
import { getAssetUrl } from '../assets'
import { useLoad, Modal, Field, ErrorState, Spinner, EmptyState, PageHeader, StatusPill, ConfirmDialog, useToast } from '../ui'

export function MenusPage() {
  const { tab } = useParams()
  const active = tab === 'create' ? 'create' : tab === 'change' ? 'change' : 'catalogue'
  return (
    <div className="stack-lg">
      <div className="subtabs">
        <Link to="/menus/catalogue" className={active === 'catalogue' ? 'active' : ''}><UtensilsCrossed size={16} /> Master Menu</Link>
        <Link to="/menus/create" className={active === 'create' ? 'active' : ''}><ChefHat size={16} /> Create Menu</Link>
        <Link to="/menus/change" className={active === 'change' ? 'active' : ''}><Zap size={16} /> Change · Quick Controls</Link>
      </div>
      {active === 'catalogue' ? <CatalogueTab /> : active === 'create' ? <CreateMenuTab /> : <ChangeTab />}
    </div>
  )
}

// ---------------- Master Menu / Catalogue ----------------
function CatalogueTab() {
  const { locationId, hasPerm, me } = useApp()
  const toast = useToast()
  const [search, setSearch] = useState('')
  const [catFilter, setCatFilter] = useState('')
  const [itemModal, setItemModal] = useState<any>(null) // null | 'new' | item
  const [priceModal, setPriceModal] = useState<any>(null)
  const [historyItem, setHistoryItem] = useState<any>(null)
  const [newCat, setNewCat] = useState('')
  const [catModal, setCatModal] = useState(false)
  const [busy, setBusy] = useState(false)
  const qs = new URLSearchParams(locationId !== 'all' ? { locationId } : {})
  const { data, error, loading, reload } = useLoad<any>(() => api(`/menus/catalogue?${qs}`), [locationId])
  const canEdit = hasPerm('menus.edit'); const canAvail = hasPerm('menus.availability'); const canPriceApply = hasPerm('menus.price_apply'); const canRequest = hasPerm('menus.price_request')
  const scopeLoc = locationId !== 'all' ? me.locations.find((l: any) => l.id === locationId)?.name : null

  const items = (data?.items || []).filter((i: any) => (!catFilter || i.categoryId === catFilter) && (!search || `${i.name} ${i.description}`.toLowerCase().includes(search.toLowerCase())))
  const addCategory = async () => {
    if (!newCat.trim()) return
    setBusy(true)
    try { await api('/menus/categories', { body: { name: newCat.trim() } }); setNewCat(''); toast.push({ tone: 'success', title: 'Category added' }); reload() } catch (e: any) { toast.push({ tone: 'error', title: 'Could not add category', detail: e.message }) } finally { setBusy(false) }
  }
  const toggleAvailability = async (item: any) => {
    const locId = locationId !== 'all' ? locationId : null
    if (!locId && !me.permissions.includes('menus.price_apply')) { toast.push({ tone: 'error', title: 'Choose one outlet', detail: 'Select a single outlet in the header to change availability.' }); return }
    try {
      const r = await api('/menus/availability', { body: { itemId: item.id, locationId: locId, available: !item.available } })
      toast.push({ tone: 'success', title: `${item.name} marked ${!item.available ? 'unavailable' : 'available'}`, detail: r.note }); reload()
    } catch (e: any) { toast.push({ tone: 'error', title: 'Availability change failed', detail: e.message }) }
  }
  const archiveItem = async (item: any) => {
    if (!confirm(`Archive "${item.name}"? Archiving hides it from menus but keeps its history. Items in use are removed from new releases.`)) return
    try { const r = await api(`/menus/items/${item.id}/archive`, { body: {} }); toast.push({ tone: 'success', title: 'Item archived', detail: r.affectedScreenIds.length ? `Update queued for ${r.affectedScreenIds.length} screen(s).` : 'No assigned screens use this item.' }); reload() } catch (e: any) { toast.push({ tone: 'error', title: 'Archive failed', detail: e.message }) }
  }

  return (
    <div className="stack-lg">
      <PageHeader title="Master Menu" subtitle={<>One structured catalogue for all menus. Amounts in {data?.currency || 'INR'} (stored as integer minor units). {scopeLoc ? `Showing effective values for ${scopeLoc}.` : 'Showing organisation base values; select an outlet in the header to see local overrides.'}</>}
        actions={<>
          <button className="btn btn-ghost btn-sm" onClick={reload}><RefreshCw size={15} /> Refresh</button>
          {canEdit ? <button className="btn btn-secondary btn-sm" onClick={() => setCatModal(true)}><Plus size={15} /> Category</button> : null}
          {canEdit ? <button className="btn btn-primary btn-sm" onClick={() => setItemModal('new')}><Plus size={15} /> New item</button> : null}
        </>} />
      {error ? <ErrorState message={error} onRetry={reload} /> : null}
      {loading && !data ? <Spinner /> : null}
      {data ? (
        <>
          <div className="toolbar">
            <div className="chip-row">
              <button className={`chip ${catFilter === '' ? 'active' : ''}`} onClick={() => setCatFilter('')}>All ({data.items.length})</button>
              {data.categories.map((c: any) => <button key={c.id} className={`chip ${catFilter === c.id ? 'active' : ''}`} onClick={() => setCatFilter(c.id)}>{c.name} ({data.items.filter((i: any) => i.categoryId === c.id).length})</button>)}
            </div>
            <div className="search-box"><Search size={16} /><input placeholder="Search items…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search menu items" /></div>
          </div>
          {data.categories.length === 0 ? <EmptyState icon={<UtensilsCrossed size={28} />} title="No categories yet" text="Add a category such as Curries, Biryanis or Beverages, then add items with prices." action={canEdit ? <button className="btn btn-primary" onClick={() => setCatModal(true)}><Plus size={16} /> Add category</button> : undefined} /> : null}
          {data.categories.length > 0 && items.length === 0 ? <EmptyState icon={<UtensilsCrossed size={26} />} title={search ? 'No items match' : 'No items in this view'} text={search ? 'Try a different search.' : 'Add your first menu item with a price.'} action={canEdit && !search ? <button className="btn btn-primary" onClick={() => setItemModal('new')}><Plus size={16} /> New item</button> : undefined} /> : null}
          {items.length > 0 ? (
            <div className="card table-wrap">
              <table className="table items-table">
                <thead><tr><th>Item</th><th>Category</th><th>Price</th><th>Availability</th><th>Updated</th><th className="right">Actions</th></tr></thead>
                <tbody>
                  {items.map((it: any) => {
                    const pending = data.pendingPrice?.filter((p: any) => p.itemId === it.id)
                    return (
                      <tr key={it.id}>
                        <td>
                          <div className="item-cell">
                            {it.previewUrl ? <img src={it.previewUrl} alt="" /> : <span className="item-noimg"><ImageIcon size={16} /></span>}
                            <div><strong>{it.name}</strong>{it.description ? <small className="muted">{it.description}</small> : null}{it.hasOverride ? <small className="override-note">Outlet override · base {formatMoney(it.basePriceMinor, it.currency)}</small> : null}{pending?.length ? <small className="pending-note">Price approval pending: {formatMoney(pending[0].priceMinor, it.currency)}</small> : null}</div>
                          </div>
                        </td>
                        <td>{data.categories.find((c: any) => c.id === it.categoryId)?.name || '—'}</td>
                        <td className="price-cell"><strong>{formatMoney(it.priceMinor, it.currency)}</strong></td>
                        <td>
                          {canAvail ? <button role="switch" aria-checked={it.available} className={`switch ${it.available ? 'on' : ''}`} onClick={() => toggleAvailability(it)} title={it.available ? 'Mark unavailable' : 'Mark available'}><span /></button> : null}
                          <StatusPill tone={it.available ? 'success' : 'danger'}>{it.available ? 'Available' : 'Unavailable'}</StatusPill>
                        </td>
                        <td>{timeAgo(it.updatedAt || null)}</td>
                        <td className="right">
                          <div className="row-actions">
                            {canEdit ? <button className="icon-btn" title="Edit item" aria-label={`Edit ${it.name}`} onClick={() => setItemModal(it)}><Pencil size={15} /></button> : null}
                            {canPriceApply || canRequest ? <button className="icon-btn" title="Change price" aria-label={`Change price of ${it.name}`} onClick={() => setPriceModal(it)}><IndianRupee size={15} /></button> : null}
                            <button className="icon-btn" title="History" aria-label={`History of ${it.name}`} onClick={() => setHistoryItem(it)}><History size={15} /></button>
                            {canEdit ? <button className="icon-btn" title="Archive item" aria-label={`Archive ${it.name}`} onClick={() => archiveItem(it)}><Archive size={15} /></button> : null}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
          <p className="muted small">To change a price or mark an item sold out fast, use <Link to="/menus/change" className="link-btn">Change · Quick Controls</Link>. Availability toggles here publish immediately for authorised roles; price changes need owner/delegated approval unless you hold that right.</p>
        </>
      ) : null}

      {catModal ? (
        <Modal title="Manage categories" onClose={() => setCatModal(false)} footer={<button className="btn btn-primary" onClick={() => setCatModal(false)}>Done</button>}>
          <div className="stack">
            {data?.categories.map((c: any) => <CategoryRow key={c.id} cat={c} onSaved={reload} />)}
            <div className="row"><input className="input" placeholder="New category name" value={newCat} onChange={(e) => setNewCat(e.target.value)} maxLength={80} /><button className="btn btn-primary" onClick={addCategory} disabled={busy || !newCat.trim()}>Add category</button></div>
          </div>
        </Modal>
      ) : null}
      {itemModal ? <ItemModal item={itemModal === 'new' ? null : itemModal} categories={data.categories} currency={data.currency} canApplyPrice={canPriceApply} onClose={() => setItemModal(null)} onSaved={() => { setItemModal(null); reload() }} /> : null}
      {priceModal ? <PriceModal item={priceModal} locations={me.locations} defaultLocationId={locationId} currency={data.currency} canApply={canPriceApply} onClose={() => setPriceModal(null)} onDone={() => { setPriceModal(null); reload() }} /> : null}
      {historyItem ? <HistoryModal item={historyItem} onClose={() => setHistoryItem(null)} /> : null}
    </div>
  )
}

function CategoryRow({ cat, onSaved }: { cat: any; onSaved: () => void }) {
  const toast = useToast()
  const [name, setName] = useState(cat.name)
  const save = async () => {
    if (!name.trim() || name === cat.name) return
    try { await api(`/menus/categories/${cat.id}`, { method: 'PATCH', body: { name: name.trim() } }); toast.push({ tone: 'success', title: 'Category renamed' }); onSaved() } catch (e: any) { toast.push({ tone: 'error', title: 'Rename failed', detail: e.message }) }
  }
  return <div className="row"><input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /><button className="btn btn-ghost btn-sm" onClick={save} disabled={!name.trim() || name === cat.name}>Rename</button></div>
}

function ItemModal({ item, categories, currency, canApplyPrice, onClose, onSaved }: { item: any; categories: any[]; currency: string; canApplyPrice: boolean; onClose: () => void; onSaved: () => void }) {
  const toast = useToast()
  const { data: assets } = useLoad<any>(() => api('/assets?kind=image'), [])
  const [form, setForm] = useState({
    name: item?.name || '', description: item?.description || '', categoryId: item?.categoryId || categories[0]?.id || '',
    price: item ? minorToInput(item.basePriceMinor ?? item.priceMinor, currency) : '', mealPeriod: item?.mealPeriod || '', imageAssetId: item?.imageAssetId || '',
    available: item ? item.baseAvailable : true, sortOrder: item?.sortOrder ?? 0,
  })
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }))
  const save = async (e?: React.FormEvent) => {
    e?.preventDefault(); setError('')
    if (!form.name.trim()) { setError('Item name is required.'); return }
    if (!form.categoryId) { setError('Choose a category.'); return }
    if (parsePriceInput(form.price, currency) == null) { setError('Enter a valid price, for example 249 or 249.50.'); return }
    setBusy(true)
    try {
      if (!item) {
        await api('/menus/items', { body: { categoryId: form.categoryId, name: form.name, description: form.description, price: form.price, mealPeriod: form.mealPeriod || undefined, imageAssetId: form.imageAssetId || null, available: form.available } })
        toast.push({ tone: 'success', title: 'Menu item created' })
      } else {
        const body: any = { name: form.name, description: form.description, categoryId: form.categoryId, mealPeriod: form.mealPeriod, imageAssetId: form.imageAssetId || null, sortOrder: Number(form.sortOrder) || 0, rowVersion: item.rowVersion }
        if (canApplyPrice) body.price = form.price
        const r = await api(`/menus/items/${item.id}`, { method: 'PATCH', body })
        toast.push({ tone: 'success', title: 'Item saved', detail: r.note || (r.affectedScreenIds?.length ? `Update queued for ${r.affectedScreenIds.length} screen(s).` : undefined) })
      }
      onSaved()
    } catch (err: any) { setError(err.message) } finally { setBusy(false) }
  }
  return (
    <Modal title={item ? `Edit ${item.name}` : 'New menu item'} onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={save as any} disabled={busy}>{busy ? 'Saving…' : item ? 'Save item' : 'Create item'}</button></>}>
      <form className="stack" onSubmit={save}>
        {error ? <div className="form-error" role="alert">{error}</div> : null}
        <div className="form-row-2">
          <Field label="Item name" required><input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} maxLength={120} autoFocus /></Field>
          <Field label="Category" required><select className="input" value={form.categoryId} onChange={(e) => set('categoryId', e.target.value)}>{categories.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        </div>
        <Field label="Description" hint="Optional. Shown on menu boards that enable descriptions."><textarea className="input" rows={2} value={form.description} onChange={(e) => set('description', e.target.value)} maxLength={600} /></Field>
        <div className="form-row-2">
          <Field label={`Base price (${currency})`} hint={item && !canApplyPrice ? 'Your role cannot change prices directly. Use “Change price” to send an approval request.' : 'Stored exactly as minor units. Example: 249 or 249.50.'}>
            <input className="input" inputMode="decimal" value={form.price} onChange={(e) => set('price', e.target.value)} disabled={!!item && !canApplyPrice} placeholder="249" />
          </Field>
          <Field label="Image"><select className="input" value={form.imageAssetId} onChange={(e) => set('imageAssetId', e.target.value)}><option value="">No image</option>{(assets?.assets || []).map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        </div>
        <div className="form-row-2">
          <Field label="Meal period (optional)"><input className="input" value={form.mealPeriod} onChange={(e) => set('mealPeriod', e.target.value)} placeholder="e.g. Lunch" maxLength={40} /></Field>
          {!item ? <Field label="Availability now"><label className="check-line"><input type="checkbox" checked={form.available} onChange={(e) => set('available', e.target.checked)} /> Available</label></Field> : <div className="muted small self-end">Use the availability switch in the list to change availability. It keeps the item and updates screens.</div>}
        </div>
        {!item ? <p className="muted small">Prices are organisation-wide base values. Outlet-specific prices can be set from “Change price” after creation.</p> : null}
      </form>
    </Modal>
  )
}

function PriceModal({ item, locations, defaultLocationId, currency, canApply, onClose, onDone }: { item: any; locations: any[]; defaultLocationId: string; currency: string; canApply: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [scope, setScope] = useState(defaultLocationId !== 'all' ? defaultLocationId : (canApply ? 'all' : (locations[0]?.id || '')))
  const [price, setPrice] = useState(minorToInput(item.priceMinor, currency))
  const [reason, setReason] = useState('')
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  const submit = async () => {
    setError('')
    if (parsePriceInput(price, currency) == null) { setError('Enter a valid price, for example 249 or 249.50.'); return }
    setBusy(true)
    try {
      const r = await api('/menus/price', { body: { itemId: item.id, locationId: scope === 'all' ? null : scope, price, reason } })
      toast.push({ tone: r.status === 'applied' ? 'success' : 'info', title: r.status === 'applied' ? 'Price updated' : 'Sent for approval', detail: r.note })
      onDone()
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  const scopeLabel = scope === 'all' ? 'All outlets (base price)' : locations.find((l: any) => l.id === scope)?.name
  return (
    <Modal title={`${canApply ? 'Change price' : 'Propose price change'}: ${item.name}`} onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy}>{busy ? 'Working…' : canApply ? 'Apply price' : 'Submit for approval'}</button></>}>
      <div className="stack">
        {error ? <div className="form-error" role="alert">{error}</div> : null}
        <div className="price-compare"><div><small>Current effective price</small><strong>{formatMoney(item.priceMinor, currency)}</strong></div><div><small>Proposed price</small><strong>{parsePriceInput(price, currency) != null ? formatMoney(parsePriceInput(price, currency)!, currency) : '—'}</strong></div></div>
        <Field label="Applies to">
          <select className="input" value={scope} onChange={(e) => setScope(e.target.value)}>
            {canApply ? <option value="all">All outlets (base price)</option> : null}
            {locations.map((l: any) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </Field>
        <Field label={`New price (${currency})`} required><input className="input" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} autoFocus /></Field>
        <Field label="Reason" hint={canApply ? 'Recorded in the audit trail and price history.' : 'Shown to the approver together with old and new price.'}><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Weekend rate / supplier cost change" maxLength={300} /></Field>
        <p className="muted small">{canApply ? <>Applying updates the {scopeLabel} price and compiles a new release for every assigned screen that shows this item. Until a screen applies the release, its old price stays on screen.</> : <>Nothing changes on screens until an owner or delegated approver accepts. You can track it in Approvals.</>}</p>
      </div>
    </Modal>
  )
}

function HistoryModal({ item, onClose }: { item: any; onClose: () => void }) {
  const { data, loading, error, reload } = useLoad<any>(() => api(`/menus/items/${item.id}/history`), [item.id])
  return (
    <Modal title={`History: ${item.name}`} onClose={onClose} wide footer={<button className="btn btn-primary" onClick={onClose}>Close</button>}>
      {loading && !data ? <Spinner /> : error ? <ErrorState message={error} onRetry={reload} /> : data ? (
        <div className="stack">
          <div><h3>Price history</h3>{data.history.length === 0 ? <p className="muted">No approved or applied price changes yet.</p> : <div className="table-wrap"><table className="table"><thead><tr><th>When</th><th>Old</th><th>New</th><th>Outlet</th><th>By</th><th>Reason</th></tr></thead><tbody>{data.history.map((h: any) => <tr key={h.id}><td>{fmtDateTime(h.created_at)}</td><td>{h.old_price_minor != null ? formatMoney(h.old_price_minor, item.currency || 'INR') : '—'}</td><td><strong>{formatMoney(h.new_price_minor, item.currency || 'INR')}</strong></td><td>{h.location_name || 'All outlets (base)'}</td><td>{h.actor_name || 'System'}</td><td>{h.reason || '—'}</td></tr>)}</tbody></table></div>}</div>
          <div><h3>Audit trail</h3>{data.audit.length === 0 ? <p className="muted">No audit events for this item.</p> : <ul className="plain-list">{data.audit.map((a: any) => <li key={a.id}><strong>{a.summary}</strong> <span className="muted">· {a.actor} · {fmtDateTime(a.createdAt)}</span></li>)}</ul>}</div>
        </div>
      ) : null}
    </Modal>
  )
}

// ---------------- Create Menu ----------------
function menuScene(data: any, template: string, orientation: string): any {
  const portrait = orientation === 'portrait' || data.orientation === 'portrait'
  const w = portrait ? 1080 : 1920, h = portrait ? 1920 : 1080
  const themes: Record<string, any> = {
    'classic-dark': { bg: '#0a1224', bg2: '#14264a', text: '#ffffff', accent: '#f5b942', sub: '#9fb3d1' },
    'warm-light': { bg: '#fbf6ee', bg2: '#f3e7d3', text: '#2a1a12', accent: '#b4532a', sub: '#7a6455' },
    'minimal-mono': { bg: '#0b0b0b', bg2: '#161616', text: '#ffffff', accent: '#ffffff', sub: '#bdbdbd' },
  }
  const th = themes[template] || themes['classic-dark']
  return {
    schema: 'vf-scene/1', width: w, height: h, background: { type: 'gradient', color: th.bg, color2: th.bg2 },
    layers: [
      { id: 'title', type: 'text', x: portrait ? 64 : 96, y: portrait ? 70 : 64, w: w - (portrait ? 128 : 500), h: portrait ? 150 : 130, text: data.title || data.name || 'OUR MENU', fontSize: portrait ? 76 : 88, fontFamily: 'Space Grotesk', fontWeight: 700, color: th.text, align: 'left', valign: 'middle', lineHeight: 1.05 },
      { id: 'rule', type: 'shape', x: portrait ? 64 : 96, y: portrait ? 232 : 208, w: portrait ? 120 : 150, h: 10, fill: th.accent, radius: 5 },
      { id: 'menublock', type: 'menu', x: portrait ? 56 : 76, y: portrait ? 290 : 268, w: w - (portrait ? 112 : 152), h: h - (portrait ? 380 : 330), menuVersionId: data.menuVersionId, columns: portrait ? 1 : 2, showDescription: true, showImage: false, showPrice: true, accentColor: th.accent, color: th.text, rowGap: 20, fontSize: portrait ? 28 : 30 },
    ],
  }
}

function CreateMenuTab() {
  const { locationId, hasPerm } = useApp()
  const toast = useToast()
  const { data, error, loading, reload } = useLoad<any>(() => api('/menus'), [])
  const { data: catData } = useLoad<any>(() => api(`/menus/catalogue${locationId !== 'all' ? `?locationId=${locationId}` : ''}`), [locationId])
  const { data: tplData } = useLoad<any>(() => api('/templates'), [])
  const [builder, setBuilder] = useState<any>(null) // {id?, name, orientation, template, config, versionId?, persisted}
  const [preview, setPreview] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const layouts = tplData?.menuLayouts || []
  const canEdit = hasPerm('menus.edit')

  const startNew = () => setBuilder({ name: '', orientation: 'landscape', template: 'classic-dark', config: { title: '', categoryIds: [], itemIds: [], unavailablePolicy: 'strike', unavailableLabel: 'Unavailable', orderBySelection: false }, persisted: false })
  const startEdit = async (m: any) => {
    try {
      const d = await api(`/menus/${m.id}${locationId !== 'all' ? `?locationId=${locationId}` : ''}`)
      setBuilder({ id: m.id, name: d.name, orientation: d.orientation, template: d.template, config: d.config, versionId: d.draftVersionId, persisted: true, state: d.draftState })
      setPreview(d.data)
    } catch (e: any) { toast.push({ tone: 'error', title: 'Could not open menu', detail: e.message }) }
  }
  const saveMenu = async (): Promise<any> => {
    if (!builder.name.trim()) { toast.push({ tone: 'error', title: 'Give the menu a name' }); return null }
    setBusy(true)
    try {
      const body = { name: builder.name.trim(), orientation: builder.orientation, template: builder.template, config: builder.config }
      let id = builder.id, versionId = builder.versionId
      if (!id) { const r = await api('/menus', { body }); id = r.id; versionId = r.versionId } else { const r = await api(`/menus/${id}`, { method: 'PUT', body }); versionId = r.versionId }
      setBuilder((b: any) => ({ ...b, id, versionId, persisted: true }))
      const p = await api(`/menus/versions/${versionId}/preview${locationId !== 'all' ? `?locationId=${locationId}` : ''}`)
      setPreview(p.data); reload()
      toast.push({ tone: 'success', title: 'Menu saved', detail: 'Saved as a version. Approve or publish it to make it available for releases.' })
      return { id, versionId }
    } catch (e: any) { toast.push({ tone: 'error', title: 'Save failed', detail: e.message }); return null } finally { setBusy(false) }
  }
  const publishMenu = async (id: string, versionId?: string) => {
    try {
      const r = await api(`/menus/${id}/publish`, { body: versionId ? { versionId } : {} })
      toast.push({ tone: r.status === 'approved' ? 'success' : 'info', title: r.status === 'approved' ? 'Menu approved' : 'Submitted for approval', detail: r.note })
      reload()
      if (builder && builder.id === id) { const d = await api(`/menus/${id}`); setBuilder({ ...builder, versionId: d.draftVersionId, state: d.draftState, persisted: true }); setPreview(d.data) }
    } catch (e: any) { toast.push({ tone: 'error', title: 'Could not approve menu', detail: e.message }) }
  }
  const activeItems = (catData?.items || [])
  const toggleId = (key: 'categoryIds' | 'itemIds', id: string) => setBuilder((b: any) => {
    const cur: string[] = b.config[key] || []
    return { ...b, config: { ...b.config, [key]: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] } }
  })

  return (
    <div className="stack-lg">
      <PageHeader title="Create Menu" subtitle="Combine catalogue items into a menu, choose an original layout, preview with live prices and availability, then approve it for playlists."
        actions={<>
          <button className="btn btn-ghost btn-sm" onClick={reload}><RefreshCw size={15} /> Refresh</button>
          {canEdit ? <button className="btn btn-primary btn-sm" onClick={startNew}><Plus size={15} /> New menu</button> : null}
        </>} />
      {error ? <ErrorState message={error} onRetry={reload} /> : null}
      {loading && !data ? <Spinner /> : null}
      {data && data.menus.length === 0 && !builder ? (
        <EmptyState icon={<ChefHat size={28} />} title="No menus yet" text="Create Breakfast, Lunch, Dinner or Beverages menus from your Master Menu items."
          action={catData?.items?.length ? <button className="btn btn-primary" onClick={startNew}><Plus size={16} /> Create your first menu</button> : <Link to="/menus/catalogue" className="btn btn-primary">Add catalogue items first</Link>} />
      ) : null}
      {data && data.menus.length > 0 && !builder ? (
        <div className="menu-grid">
          {data.menus.map((m: any) => (
            <div key={m.id} className="card menu-card">
              <div className="row between"><strong>{m.name}</strong><StatusPill tone={m.approved ? 'success' : 'neutral'}>{m.approved ? 'Approved' : 'Draft'}</StatusPill></div>
              <p className="muted small">{m.orientation} · v{m.draftVersionNo} · {m.itemCount} item(s) · layout {m.template.replace(/-/g, ' ')} · edited {timeAgo(m.updatedAt)}</p>
              <div className="row-actions">
                {canEdit ? <button className="btn btn-secondary btn-sm" onClick={() => startEdit(m)}>Edit</button> : null}
                {hasPerm('menus.edit') ? <button className="btn btn-primary btn-sm" onClick={async () => { const r = await saveDup(m, toast, reload); if (r) startEdit({ id: r.id }) }}><Copy size={14} /> Duplicate</button> : null}
                <button className="btn btn-ghost btn-sm" onClick={() => publishMenu(m.id)}><CheckCircle2 size={14} /> {m.approved ? 'Approved' : 'Approve / Publish'}</button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {builder ? (
        <div className="builder-grid">
          <section className="card">
            <div className="card-head"><div><h2>{builder.id ? 'Edit menu' : 'New menu'}</h2><p className="muted">Saving creates a draft version. Approving makes it available for publish.</p></div><button className="link-btn" onClick={() => { setBuilder(null); setPreview(null) }}>Close</button></div>
            <div className="stack">
              <div className="form-row-2">
                <Field label="Menu name" required><input className="input" value={builder.name} onChange={(e) => setBuilder({ ...builder, name: e.target.value })} placeholder="e.g. Lunch Menu" maxLength={120} /></Field>
                <Field label="Orientation"><select className="input" value={builder.orientation} onChange={(e) => setBuilder({ ...builder, orientation: e.target.value })}><option value="landscape">Landscape</option><option value="portrait">Portrait</option></select></Field>
              </div>
              <div className="form-row-2">
                <Field label="Layout template"><select className="input" value={builder.template} onChange={(e) => setBuilder({ ...builder, template: e.target.value, config: { ...builder.config, template: e.target.value } })}>{layouts.map((l: any) => <option key={l.id} value={l.id}>{l.label}</option>)}</select></Field>
                <Field label="Board heading"><input className="input" value={builder.config.title || ''} onChange={(e) => setBuilder({ ...builder, config: { ...builder.config, title: e.target.value } })} placeholder={builder.name || 'OUR MENU'} maxLength={120} /></Field>
              </div>
              <div className="form-row-3">
                <Field label="Unavailable style"><select className="input" value={builder.config.unavailablePolicy} onChange={(e) => setBuilder({ ...builder, config: { ...builder.config, unavailablePolicy: e.target.value } })}><option value="strike">Strike-through + label</option><option value="dim">Dim + label</option><option value="hide">Hide unavailable items</option></select></Field>
                <Field label="Unavailable label"><input className="input" value={builder.config.unavailableLabel || ''} onChange={(e) => setBuilder({ ...builder, config: { ...builder.config, unavailableLabel: e.target.value } })} placeholder="Unavailable / Sold out" maxLength={40} /></Field>
                <Field label="Order"><label className="check-line"><input type="checkbox" checked={!!builder.config.orderBySelection} onChange={(e) => setBuilder({ ...builder, config: { ...builder.config, orderBySelection: e.target.checked } })} /> Use selection order</label></Field>
              </div>
              <div className="picker-block">
                <div className="picker-head"><strong>Include categories</strong><span className="muted small">Leave all unchecked to include every category.</span></div>
                <div className="check-grid">
                  {(catData?.categories || []).map((c: any) => <label key={c.id} className="check-chip"><input type="checkbox" checked={(builder.config.categoryIds || []).includes(c.id)} onChange={() => toggleId('categoryIds', c.id)} /> {c.name}</label>)}
                </div>
              </div>
              <div className="picker-block">
                <div className="picker-head"><strong>Select items</strong><span className="muted small">{(builder.config.itemIds || []).length ? `${builder.config.itemIds.length} selected` : 'All active items in the chosen categories'}</span>
                  <div className="row"><button className="link-btn" onClick={() => setBuilder({ ...builder, config: { ...builder.config, itemIds: activeItems.filter((i: any) => !builder.config.categoryIds?.length || builder.config.categoryIds.includes(i.categoryId)).map((i: any) => i.id) } })}>Select shown</button><button className="link-btn" onClick={() => setBuilder({ ...builder, config: { ...builder.config, itemIds: [] } })}>Clear (use all)</button></div>
                </div>
                <div className="item-picker-list">
                  {activeItems.filter((i: any) => !builder.config.categoryIds?.length || builder.config.categoryIds.includes(i.categoryId)).map((it: any) => (
                    <label key={it.id} className="item-pick-row">
                      <input type="checkbox" checked={(builder.config.itemIds || []).includes(it.id)} onChange={() => toggleId('itemIds', it.id)} />
                      <span className="item-pick-name">{it.name}</span>
                      <span className="muted small">{catData?.categories.find((c: any) => c.id === it.categoryId)?.name}</span>
                      <span>{formatMoney(it.priceMinor, it.currency)}</span>
                      {!it.available ? <StatusPill tone="danger">Unavailable</StatusPill> : null}
                    </label>
                  ))}
                  {activeItems.length === 0 ? <p className="muted">No active catalogue items. <Link to="/menus/catalogue" className="link-btn">Add items in Master Menu</Link>.</p> : null}
                </div>
              </div>
              <div className="row">
                <button className="btn btn-primary" onClick={saveMenu} disabled={busy || !canEdit}><CheckCircle2 size={16} /> {busy ? 'Saving…' : 'Save menu version'}</button>
                {builder.id ? <button className="btn btn-secondary" onClick={() => publishMenu(builder.id, builder.versionId)} disabled={busy}><Rocket size={16} /> {builder.state === 'approved' ? 'Re-approve' : 'Approve / Publish'}</button> : null}
                {builder.id && hasPerm('designs.edit') ? <Link to="/studio" className="link-btn">Tip: for a custom layout, add a Menu block in Design Studio →</Link> : null}
              </div>
            </div>
          </section>
          <section className="card preview-card">
            <div className="card-head"><div><h2>Menu preview</h2><p className="muted">{preview ? `${preview.name} · saved version${builder.versionNo ? ` v${builder.versionNo}` : ''}${locationId !== 'all' ? ' · current outlet prices' : ' · base prices'}` : 'Save the menu to render a preview using live data.'}</p></div></div>
            <div className="menu-preview-stage">
              {preview ? <ScaledScene scene={menuScene(preview, builder.template, builder.orientation)} menus={{ [preview.menuVersionId]: preview }} getAssetUrl={getAssetUrl} background="#0b1220" /> : <div className="preview-fallback"><ChefHat size={28} /><span>Preview appears after saving</span></div>}
            </div>
            {preview ? <p className="muted small">{preview.items.length} item(s) · unavailable policy: {preview.unavailablePolicy} · label “{preview.unavailableLabel}”. Mark items unavailable in Quick Controls to test the sold-out style.</p> : null}
          </section>
        </div>
      ) : null}
    </div>
  )
}

async function saveDup(m: any, toast: any, reload: () => void) {
  try { const r = await api(`/menus/${m.id}/duplicate`, { body: {} }); toast.push({ tone: 'success', title: 'Menu duplicated' }); reload(); return r } catch (e: any) { toast.push({ tone: 'error', title: 'Duplicate failed', detail: e.message }); return null }
}

// ---------------- Change / Quick Controls ----------------
function ChangeTab() {
  const { locationId, hasPerm, me } = useApp()
  const toast = useToast()
  const [search, setSearch] = useState('')
  const [catFilter, setCatFilter] = useState('')
  const [priceModal, setPriceModal] = useState<any>(null)
  const [busyId, setBusyId] = useState('')
  const [lastResult, setLastResult] = useState<any>(null)
  const qs = new URLSearchParams(locationId !== 'all' ? { locationId } : {})
  const { data, error, loading, reload } = useLoad<any>(() => api(`/menus/catalogue?${qs}`), [locationId])
  useEffect(() => { const t = setInterval(reload, 15000); return () => clearInterval(t) }, [reload])
  const canAvail = hasPerm('menus.availability'); const canPriceApply = hasPerm('menus.price_apply'); const canRequest = hasPerm('menus.price_request')
  const scope = locationId !== 'all' ? me.locations.find((l: any) => l.id === locationId)?.name : (canPriceApply ? 'All outlets (base settings)' : null)
  const scopeOk = locationId !== 'all' || canPriceApply
  const items = (data?.items || []).filter((i: any) => (!catFilter || i.categoryId === catFilter) && (!search || i.name.toLowerCase().includes(search.toLowerCase())))

  const toggle = async (item: any) => {
    setBusyId(item.id)
    try {
      const r = await api('/menus/availability', { body: { itemId: item.id, locationId: locationId !== 'all' ? locationId : null, available: !item.available } })
      setLastResult({ name: item.name, ...r })
      toast.push({ tone: 'success', title: `${item.name} → ${!item.available ? 'Unavailable' : 'Available'}`, detail: r.note })
      reload()
    } catch (e: any) { toast.push({ tone: 'error', title: 'Change failed', detail: e.message }) } finally { setBusyId('') }
  }

  return (
    <div className="stack-lg">
      <PageHeader title="Change · Quick Controls" subtitle="Fast availability and price actions for service time. Toggles are immediate for authorised staff; price proposals wait for an owner."
        actions={<button className="btn btn-ghost btn-sm" onClick={reload}><RefreshCw size={15} /> Refresh</button>} />
      {!scopeOk ? <div className="banner banner-warn"><Zap size={16} /><div>Select a single outlet in the header to change availability, or ask an owner to change base settings.</div></div> : <div className="scope-banner">Changes apply to: <strong>{scope}</strong>{canAvail ? '' : ' · your role can view only'}</div>}
      {error ? <ErrorState message={error} onRetry={reload} /> : null}
      {loading && !data ? <Spinner /> : null}
      {lastResult ? (
        <div className={`banner ${lastResult.releaseId ? 'banner-info' : 'banner-warn'}`}>
          <CheckCircle2 size={16} />
          <div><strong>{lastResult.name}</strong> is now {lastResult.available ? 'available' : 'unavailable'}. {lastResult.note} {lastResult.releaseId ? 'The update is queued; screens apply it when they next sync (offline screens keep showing the old state until they reconnect).' : ''}</div>
        </div>
      ) : null}
      {data ? (
        <>
          <div className="toolbar">
            <div className="chip-row">
              <button className={`chip ${catFilter === '' ? 'active' : ''}`} onClick={() => setCatFilter('')}>All</button>
              {data.categories.map((c: any) => <button key={c.id} className={`chip ${catFilter === c.id ? 'active' : ''}`} onClick={() => setCatFilter(c.id)}>{c.name}</button>)}
            </div>
            <div className="search-box"><Search size={16} /><input placeholder="Search item to mark sold out…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search items" /></div>
          </div>
          {items.length === 0 ? <EmptyState icon={<UtensilsCrossed size={26} />} title="No items found" text="Add items in Master Menu or clear the search." /> : (
            <div className="quick-grid">
              {items.map((it: any) => {
                const pending = data.pendingPrice?.filter((p: any) => p.itemId === it.id)
                return (
                  <div key={it.id} className={`card quick-card ${it.available ? '' : 'soldout'}`}>
                    <div className="quick-top">
                      {it.previewUrl ? <img src={it.previewUrl} alt="" /> : <span className="item-noimg"><UtensilsCrossed size={18} /></span>}
                      <div className="quick-title"><strong>{it.name}</strong><small className="muted">{data.categories.find((c: any) => c.id === it.categoryId)?.name}{it.mealPeriod ? ` · ${it.mealPeriod}` : ''}</small></div>
                    </div>
                    <div className="quick-price"><span>{formatMoney(it.priceMinor, it.currency)}</span>{it.hasOverride ? <small className="override-note">base {formatMoney(it.basePriceMinor, it.currency)}</small> : null}{it.availableUntil ? <small className="muted">Auto-restores {fmtDateTime(it.availableUntil)}</small> : null}</div>
                    {pending?.length ? <div className="pending-note">Price approval pending: {formatMoney(pending[0].priceMinor, it.currency)}</div> : null}
                    <div className="quick-actions">
                      <button role="switch" aria-checked={it.available} disabled={!canAvail || !scopeOk || busyId === it.id} className={`big-switch ${it.available ? 'on' : ''}`} onClick={() => toggle(it)}>
                        <span className="switch-track"><span /></span>{it.available ? 'Available' : 'Sold out / Unavailable'}
                      </button>
                      {canPriceApply || canRequest ? <button className="btn btn-secondary btn-sm" onClick={() => setPriceModal(it)} onClickCapture={(e) => e.stopPropagation()}><IndianRupee size={14} /> {canPriceApply ? 'Change price' : 'Propose price'}</button> : null}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </>
      ) : null}
      <p className="muted small">Marking an item unavailable keeps its record, price and place in the menu. It shows the unavailable style in linked menu blocks and bound fields, and restores automatically when set back or when a timed window ends.</p>
      {priceModal ? <PriceModal item={priceModal} locations={me.locations} defaultLocationId={locationId} currency={data.currency} canApply={canPriceApply} onClose={() => setPriceModal(null)} onDone={() => { setPriceModal(null); reload() }} /> : null}
    </div>
  )
}
