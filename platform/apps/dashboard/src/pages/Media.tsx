import React, { useCallback, useRef, useState } from 'react'
import { Upload, Search, Images, Film, Music, Trash2, Archive, RefreshCw, Pencil, FileImage, AlertTriangle, FolderOpen, X } from 'lucide-react'
import { api, fmtBytes, fmtDateTime, timeAgo } from '../api'
import { useApp } from '../App'
import { useLoad, Modal, ErrorState, Spinner, EmptyState, PageHeader, Field, useToast, ConfirmDialog } from '../ui'

async function readMediaMeta(file: File): Promise<{ width?: number; height?: number; durationMs?: number }> {
  const url = URL.createObjectURL(file)
  try {
    if (file.type.startsWith('image/')) {
      return await new Promise((resolve) => {
        const img = new Image()
        img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight })
        img.onerror = () => resolve({})
        setTimeout(() => resolve({}), 3000)
        img.src = url
      })
    }
    if (file.type.startsWith('video/')) {
      return await new Promise((resolve) => {
        const v = document.createElement('video')
        v.preload = 'metadata'
        v.onloadedmetadata = () => resolve({ width: v.videoWidth || undefined, height: v.videoHeight || undefined, durationMs: Number.isFinite(v.duration) ? Math.round(v.duration * 1000) : undefined })
        v.onerror = () => resolve({})
        setTimeout(() => resolve({}), 4000)
        v.src = url
      })
    }
    if (file.type.startsWith('audio/')) {
      return await new Promise((resolve) => {
        const a = document.createElement('audio')
        a.preload = 'metadata'
        a.onloadedmetadata = () => resolve({ durationMs: Number.isFinite(a.duration) ? Math.round(a.duration * 1000) : undefined })
        a.onerror = () => resolve({})
        setTimeout(() => resolve({}), 4000)
        a.src = url
      })
    }
    return {}
  } finally { URL.revokeObjectURL(url) }
}

export default function MediaPage() {
  const { hasPerm } = useApp()
  const toast = useToast()
  const [kind, setKind] = useState('')
  const [search, setSearch] = useState('')
  const [uploading, setUploading] = useState<{ name: string; status: 'uploading' | 'done' | 'error'; detail?: string }[]>([])
  const [dragOver, setDragOver] = useState(false)
  const [details, setDetails] = useState<any>(null)
  const [renaming, setRenaming] = useState<any>(null)
  const [renameVal, setRenameVal] = useState('')
  const [confirmArchive, setConfirmArchive] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const params = new URLSearchParams({ ...(kind ? { kind } : {}), ...(search ? { search } : {}) })
  const { data, error, loading, reload } = useLoad<any>(() => api(`/assets?${params}`), [kind, search])
  const canUpload = hasPerm('media.upload'); const canManage = hasPerm('media.manage')

  const uploadFiles = useCallback(async (files: FileList | File[]) => {
    const list = Array.from(files)
    if (list.length === 0) return
    if (!canUpload) { toast.push({ tone: 'error', title: 'You cannot upload media', detail: 'Your role does not include upload permission.' }); return }
    const items = list.map((f) => ({ name: f.name, status: 'uploading' as const }))
    setUploading((cur) => [...cur, ...items])
    for (const file of list) {
      try {
        const meta = await readMediaMeta(file)
        const form = new FormData()
        form.append('file', file, file.name)
        if (meta.width) form.append('width', String(meta.width))
        if (meta.height) form.append('height', String(meta.height))
        if (meta.durationMs) form.append('durationMs', String(meta.durationMs))
        await api('/assets', { form })
        setUploading((cur) => cur.map((u) => u.name === file.name && u.status === 'uploading' ? { ...u, status: 'done' } : u))
      } catch (err: any) {
        setUploading((cur) => cur.map((u) => u.name === file.name && u.status === 'uploading' ? { ...u, status: 'error', detail: err.message } : u))
      }
    }
    reload()
    setTimeout(() => setUploading((cur) => cur.filter((u) => u.status === 'uploading')), 6000)
  }, [canUpload, reload, toast])

  const doRename = async () => {
    if (!renaming || !renameVal.trim()) return
    setBusy(true)
    try { await api(`/assets/${renaming.id}`, { method: 'PATCH', body: { name: renameVal.trim() } }); setRenaming(null); toast.push({ tone: 'success', title: 'Media renamed' }); reload(); if (details?.id === renaming.id) setDetails({ ...details, name: renameVal.trim() }) }
    catch (e: any) { toast.push({ tone: 'error', title: 'Rename failed', detail: e.message }) } finally { setBusy(false) }
  }
  const archive = async (asset: any) => {
    setBusy(true)
    try { await api(`/assets/${asset.id}/archive`, { method: 'POST', body: {} }); toast.push({ tone: 'success', title: 'Media archived', detail: 'It is hidden from the library. Restore it from Reports → storage or by unhiding archived items.' }); setConfirmArchive(null); setDetails(null); reload() }
    catch (e: any) { toast.push({ tone: 'error', title: 'Cannot archive media', detail: e.message }); setConfirmArchive(null) } finally { setBusy(false) }
  }
  const usagePct = data ? Math.min(100, Math.round((data.storage.usedBytes / data.storage.quotaBytes) * 100)) : 0

  return (
    <div className="stack-lg">
      <PageHeader title="Media Library" subtitle="One reusable library for images, video and audio across playlists, designs and menu items."
        actions={<>
          <button className="btn btn-ghost btn-sm" onClick={reload}><RefreshCw size={15} /> Refresh</button>
          {canUpload ? <button className="btn btn-primary btn-sm" onClick={() => inputRef.current?.click()}><Upload size={15} /> Upload files</button> : null}
        </>} />
      <input ref={inputRef} type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,audio/mpeg,audio/wav,audio/mp4" hidden onChange={(e) => { if (e.target.files) uploadFiles(e.target.files); e.target.value = '' }} />

      <div className="storage-card card">
        <div className="storage-row"><FolderOpen size={18} /><div className="storage-bar"><span style={{ width: `${usagePct}%` }} /></div><strong>{fmtBytes(data?.storage.usedBytes || 0)}</strong><span className="muted">of {fmtBytes(data?.storage.quotaBytes || 0)} used</span></div>
      </div>

      <div className={`dropzone ${dragOver ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setDragOver(true) }} onDragLeave={() => setDragOver(false)} onDrop={(e) => { e.preventDefault(); setDragOver(false); if (e.dataTransfer.files?.length) uploadFiles(e.dataTransfer.files) }}>
        <Upload size={20} />
        <div><strong>Drag and drop files here</strong><span> or use Upload files. JPEG, PNG, WebP, GIF, MP4, WebM, MP3, WAV, M4A · up to 300 MB each. Files are checked by content, not just extension.</span></div>
      </div>

      {uploading.length > 0 ? (
        <div className="upload-list card">
          {uploading.map((u, i) => (
            <div key={i} className={`upload-row upload-${u.status}`}>
              {u.status === 'uploading' ? <Spinner label="" /> : null}
              <span>{u.name}</span>
              <span className="upload-state">{u.status === 'uploading' ? 'Uploading…' : u.status === 'done' ? 'Uploaded & ready' : `Failed: ${u.detail}`}</span>
              {u.status !== 'uploading' ? <button className="icon-btn" aria-label="Dismiss" onClick={() => setUploading((cur) => cur.filter((_, idx) => idx !== i))}><X size={14} /></button> : null}
            </div>
          ))}
        </div>
      ) : null}

      <div className="toolbar">
        <div className="chip-row">
          {[{ k: '', l: 'All', i: <Images size={15} /> }, { k: 'image', l: 'Images', i: <FileImage size={15} /> }, { k: 'video', l: 'Videos', i: <Film size={15} /> }, { k: 'audio', l: 'Audio', i: <Music size={15} /> }].map((c) => (
            <button key={c.k} className={`chip ${kind === c.k ? 'active' : ''}`} onClick={() => setKind(c.k)}>{c.i}{c.l}</button>
          ))}
        </div>
        <div className="search-box"><Search size={16} /><input placeholder="Search media…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search media" /></div>
      </div>

      {error ? <ErrorState message={error} onRetry={reload} /> : null}
      {loading && !data ? <Spinner /> : null}
      {data && data.assets.length === 0 ? (
        <EmptyState icon={<Images size={28} />} title={search || kind ? 'No media matches these filters' : 'Your media library is empty'}
          text="Upload food photos, promotional videos or background music. Nothing is shared with other organisations."
          action={canUpload ? <button className="btn btn-primary" onClick={() => inputRef.current?.click()}><Upload size={16} /> Upload files</button> : undefined} />
      ) : null}
      {data && data.assets.length > 0 ? (
        <div className="media-grid">
          {data.assets.map((a: any) => (
            <div key={a.id} className="card media-card">
              <button className="media-thumb" onClick={() => setDetails(a)} aria-label={`Open ${a.name}`}>
                {a.kind === 'image' ? <img src={a.previewUrl} alt={a.name} loading="lazy" /> : a.kind === 'video' ? <video src={a.previewUrl} muted preload="metadata" /> : <Music size={34} />}
                <span className="media-kind">{a.kind}</span>
              </button>
              <div className="media-info">
                <strong title={a.name}>{a.name}</strong>
                <small>{fmtBytes(a.sizeBytes)}{a.width && a.height ? ` · ${a.width}×${a.height}` : ''}{a.durationMs ? ` · ${Math.round(a.durationMs / 1000)}s` : ''}</small>
                <small className="muted">Used in {a.usage} place{a.usage === 1 ? '' : 's'} · {timeAgo(a.createdAt)}</small>
              </div>
              <div className="media-actions">
                {canManage ? <button className="icon-btn" title="Rename" aria-label={`Rename ${a.name}`} onClick={() => { setRenaming(a); setRenameVal(a.name) }}><Pencil size={15} /></button> : null}
                {canManage ? <button className="icon-btn" title="Archive" aria-label={`Archive ${a.name}`} onClick={() => setConfirmArchive(a)}><Archive size={15} /></button> : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {details ? <AssetDetail asset={details} onClose={() => setDetails(null)} onRename={(a) => { setRenaming(a); setRenameVal(a.name) }} onArchive={(a) => setConfirmArchive(a)} /> : null}
      {renaming ? (
        <Modal title="Rename media" onClose={() => setRenaming(null)} footer={<><button className="btn btn-ghost" onClick={() => setRenaming(null)}>Cancel</button><button className="btn btn-primary" disabled={busy || !renameVal.trim()} onClick={doRename}>Save name</button></>}>
          <Field label="Display name" hint="The stable asset ID and stored file do not change."><input className="input" value={renameVal} onChange={(e) => setRenameVal(e.target.value)} maxLength={160} autoFocus /></Field>
        </Modal>
      ) : null}
      {confirmArchive ? (
        <ConfirmDialog title="Archive this media?" danger confirmLabel="Archive" busy={busy} onCancel={() => setConfirmArchive(null)} onConfirm={() => archive(confirmArchive)}
          message={<p><strong>{confirmArchive.name}</strong> is archived only if nothing uses it. If it is referenced by a playlist, design or menu item, the archive is blocked and the references are listed.</p>} />
      ) : null}
    </div>
  )
}

function AssetDetail({ asset, onClose, onRename, onArchive }: { asset: any; onClose: () => void; onRename: (a: any) => void; onArchive: (a: any) => void }) {
  const { hasPerm } = useApp()
  const toast = useToast()
  const { data: refData, loading } = useLoad<{ references: string[] }>(() => api(`/assets/${asset.id}/references`), [asset.id])
  const [busy, setBusy] = useState(false)
  const restore = async () => {
    setBusy(true)
    try { await api(`/assets/${asset.id}/restore`, { method: 'POST', body: {} }); toast.push({ tone: 'success', title: 'Media restored' }); onClose() } catch (e: any) { toast.push({ tone: 'error', title: 'Restore failed', detail: e.message }) } finally { setBusy(false) }
  }
  return (
    <Modal title={asset.name} onClose={onClose} wide footer={<>
      {hasPerm('media.manage') ? <button className="btn btn-ghost btn-sm" onClick={() => onRename(asset)}><Pencil size={15} /> Rename</button> : null}
      {hasPerm('media.manage') ? <button className="btn btn-danger-ghost btn-sm" onClick={() => onArchive(asset)}><Archive size={15} /> Archive</button> : null}
      <button className="btn btn-primary btn-sm" onClick={onClose}>Close</button>
    </>}>
      <div className="asset-detail">
        <div className="asset-detail-preview">
          {asset.kind === 'image' ? <img src={asset.previewUrl} alt={asset.name} /> : asset.kind === 'video' ? <video src={asset.previewUrl} controls playsInline /> : <audio src={asset.previewUrl} controls />}
        </div>
        <div className="asset-detail-meta">
          <dl className="kv">
            <div><dt>Kind</dt><dd>{asset.kind} ({asset.mime})</dd></div>
            <div><dt>Original filename</dt><dd>{asset.filename}</dd></div>
            <div><dt>Size</dt><dd>{fmtBytes(asset.sizeBytes)}</dd></div>
            {asset.width && asset.height ? <div><dt>Dimensions</dt><dd>{asset.width} × {asset.height}</dd></div> : null}
            {asset.durationMs ? <div><dt>Duration</dt><dd>{Math.round(asset.durationMs / 1000)} seconds</dd></div> : null}
            <div><dt>SHA-256</dt><dd><code className="code-inline">{asset.sha256}</code></dd></div>
            <div><dt>Uploaded</dt><dd>{fmtDateTime(asset.createdAt)}</dd></div>
            <div><dt>Status</dt><dd>Ready · processed locally on upload, served through authenticated routes</dd></div>
          </dl>
          <h3>Used by</h3>
          {loading ? <Spinner label="Checking references…" /> : refData?.references?.length ? <ul className="plain-list">{refData.references.map((r, i) => <li key={i}>{r}</li>)}</ul> : <p className="muted">Not used in any playlist, design or menu item.</p>}
          {refData?.references?.length ? <p className="muted small"><AlertTriangle size={13} /> Remove these references before archiving. Removing media from a playlist does not delete it from the library.</p> : null}
        </div>
      </div>
    </Modal>
  )
}
