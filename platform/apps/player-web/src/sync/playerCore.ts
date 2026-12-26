// Browser player core shared by the TV/desktop player UI.
// Responsibilities: pairing, device credential storage, manifest pull, download ->
// SHA-256 verify -> store -> activate, offline cache, heartbeats, commands and
// playback event delivery. All network calls go to the same versioned device API
// that a native TV shell would use.
import { MANIFEST_SCHEMA, type Manifest, type AssetRef } from '@shared/index.ts'

export const APP_VERSION = '1.0.0'
const LS_DEVICE = 'vf.player.device.v1'
const LS_MANIFEST = 'vf.player.manifest.v1'
const DB_NAME = 'vf-player-media'
const STORE = 'assets'

export type ScreenInfo = { id: string; name: string; orientation: 'landscape' | 'portrait'; orientationMode: string; orgName: string; locationName: string }
export type PairingInfo = { code: string; expiresAt: string }
export type PlayerState = {
  ready: boolean
  paired: boolean
  pairing: PairingInfo | null
  pairingError: string | null
  screen: ScreenInfo | null
  manifest: Manifest | null
  generation: number
  manifestHash: string | null
  syncing: boolean
  syncError: string | null
  lastSyncAt: string | null
  online: boolean
  notice: string | null
  assetCount: number
  cacheBytes: number
  pendingApply: boolean
  commandsHandled: number
}
export type PlaybackInfo = {
  state: 'playing' | 'idle' | 'paused'
  currentItem: { type: string; label: string; startedAt: string } | null
  activeSource: string | null
}

class UnauthorizedError extends Error {}

function uuid(): string {
  try { return crypto.randomUUID() } catch { return `e-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}` }
}
function lsGet(key: string): any {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : null } catch { return null }
}
function lsSet(key: string, val: any) { try { if (val == null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(val)) } catch { /* storage full or blocked */ } }

// ---------- IndexedDB blob store (works in insecure contexts too) ----------
let dbPromise: Promise<IDBDatabase> | null = null
function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    let req: IDBOpenDBRequest
    try { req = indexedDB.open(DB_NAME, 1) } catch (e) { reject(e); return }
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE) }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error || new Error('IndexedDB unavailable'))
  })
  dbPromise.catch(() => { dbPromise = null })
  return dbPromise
}
async function idbGet<T = any>(key: string): Promise<T | undefined> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const r = db.transaction(STORE, 'readonly').objectStore(STORE).get(key)
    r.onsuccess = () => resolve(r.result as T | undefined)
    r.onerror = () => reject(r.error)
  })
}
async function idbPut(key: string, val: any): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(val, key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error || new Error('Storage write aborted'))
  })
}
async function idbDelete(key: string): Promise<void> {
  const db = await openDb()
  return new Promise((resolve) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).delete(key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => resolve()
  })
}
async function idbKeys(): Promise<string[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const r = db.transaction(STORE, 'readonly').objectStore(STORE).getAllKeys()
    r.onsuccess = () => resolve((r.result || []) as string[])
    r.onerror = () => reject(r.error)
  })
}

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('Secure context is required for SHA-256 verification. Open the player over HTTPS or from localhost.')
  const digest = await crypto.subtle.digest('SHA-256', buf)
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

type CacheRecord = { sha256: string; mime: string; sizeBytes: number; blob: Blob; savedAt: string }

export class PlayerCore {
  state: PlayerState = {
    ready: false, paired: false, pairing: null, pairingError: null, screen: null, manifest: null, generation: 0, manifestHash: null,
    syncing: false, syncError: null, lastSyncAt: null, online: typeof navigator === 'undefined' ? true : navigator.onLine,
    notice: null, assetCount: 0, cacheBytes: 0, pendingApply: false, commandsHandled: 0,
  }
  private listeners = new Set<() => void>()
  private assetUrls = new Map<string, string>()
  private device: { deviceToken: string; screen: ScreenInfo } | null = null
  private manifest: Manifest | null = null
  private manifestHash: string | null = null
  private generation = 0
  private pendingApplied: { generation: number; manifestHash: string } | null = null
  private pairingSession: { id: string; secret: string; expiresAt: string } | null = null
  private pairingTimer: any = null
  private syncTimer: any = null
  private hbTimer: any = null
  private cmdTimer: any = null
  private flushTimer: any = null
  private syncing = false
  private syncQueued = false
  private playback: PlaybackInfo = { state: 'idle', currentItem: null, activeSource: null }
  private playbackQueue: any[] = []
  private lastError: string | null = null
  private booted = false
  private pollsInFlight = false

  // ---------- store plumbing ----------
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  getState = () => this.state
  private setState(patch: Partial<PlayerState>) { this.state = { ...this.state, ...patch }; for (const fn of this.listeners) fn() }

  setPlayback(info: Partial<PlaybackInfo>) { this.playback = { ...this.playback, ...info } }
  setNotice(notice: string | null) { if (this.state.notice !== notice) this.setState({ notice }) }
  getAssetUrl = (assetId: string): string | null => this.assetUrls.get(assetId) || null

  // ---------- boot ----------
  async boot() {
    if (this.booted) return
    this.booted = true
    window.addEventListener('online', () => { this.setState({ online: true }); this.syncNow() })
    window.addEventListener('offline', () => this.setState({ online: false }))
    const savedDevice = lsGet(LS_DEVICE)
    if (savedDevice?.deviceToken && savedDevice?.screen?.id) {
      this.device = savedDevice
      const savedManifest = lsGet(LS_MANIFEST)
      if (savedManifest && savedManifest.schema === MANIFEST_SCHEMA && savedManifest.screen?.id === savedDevice.screen.id && savedManifest.manifest?.schema === MANIFEST_SCHEMA) {
        this.manifest = savedManifest.manifest
        this.manifestHash = savedManifest.manifestHash
        this.generation = Number(savedManifest.generation) || 0
      }
      await this.rebuildAssetUrls()
      this.setState({ ready: true, paired: true, screen: savedDevice.screen, manifest: this.manifest, generation: this.generation, manifestHash: this.manifestHash, cacheBytes: this.activeAssetBytes() })
      this.startLoops()
      this.syncNow()
    } else {
      this.setState({ ready: true, paired: false })
      this.createPairing()
    }
  }

  // ---------- pairing ----------
  private platformInfo() {
    const ua = navigator.userAgent || ''
    const isAndroid = /Android/i.test(ua) && !/Windows/i.test(ua)
    let model: string | null = null
    const m = /Android[^;]*;\s*([^;)]+?)(?:\s+Build|\))/i.exec(ua)
    if (m) model = m[1].trim().slice(0, 80)
    const v = document.createElement('video')
    return {
      platform: isAndroid ? 'android_web' : 'web', appVersion: APP_VERSION, model, osVersion: ua.slice(0, 80),
      width: Math.round(window.screen?.width || 0), height: Math.round(window.screen?.height || 0),
      capabilities: {
        video: true, audio: true, storage: 'indexeddb', fullscreen: !!document.documentElement.requestFullscreen,
        h264: v.canPlayType('video/mp4; codecs="avc1.42E01E"') !== '', webm: v.canPlayType('video/webm') !== '',
      },
    }
  }
  stopPairing() { if (this.pairingTimer) { clearInterval(this.pairingTimer); clearTimeout(this.pairingTimer); this.pairingTimer = null } }
  async createPairing() {
    this.stopPairing()
    try {
      const res = await fetch('/api/v1/device/pairing-sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(this.platformInfo()) })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.code) throw new Error(data?.error?.message || `Could not start pairing (${res.status}).`)
      this.pairingSession = { id: data.pairingSessionId, secret: data.pollSecret, expiresAt: data.expiresAt }
      this.setState({ ready: true, paired: false, pairing: { code: data.code, expiresAt: data.expiresAt }, pairingError: null })
      this.pairingTimer = setInterval(() => this.pollPairing(), Number(data.pollIntervalMs) || 2000)
    } catch (e: any) {
      this.pairingSession = null
      this.setState({ ready: true, pairing: null, pairingError: e?.message || 'Cannot reach the server. Retrying…' })
      this.pairingTimer = setTimeout(() => this.createPairing(), 5000)
    }
  }
  private async pollPairing() {
    const s = this.pairingSession
    if (!s) return
    if (Date.parse(s.expiresAt) <= Date.now()) { await this.createPairing(); return }
    try {
      const res = await fetch(`/api/v1/device/pairing-sessions/${s.id}`, { headers: { 'X-Device-Secret': s.secret }, cache: 'no-store' })
      if (res.status === 404) { await this.createPairing(); return }
      if (!res.ok) return
      const data = await res.json()
      if (data.status === 'claimed') {
        if (!data.deviceToken) { await this.createPairing(); return }
        this.stopPairing(); this.pairingSession = null
        this.device = { deviceToken: data.deviceToken, screen: data.screen }
        lsSet(LS_DEVICE, this.device)
        this.setState({ paired: true, pairing: null, pairingError: null, screen: data.screen, notice: null })
        this.startLoops()
        this.syncNow()
      } else if (data.status === 'expired') {
        await this.createPairing()
      }
    } catch { /* offline; the countdown keeps running and poll retries */ }
  }

  private stopLoops() {
    for (const t of [this.syncTimer, this.hbTimer, this.cmdTimer, this.flushTimer]) { if (t) { clearInterval(t); clearTimeout(t) } }
    this.syncTimer = this.hbTimer = this.cmdTimer = this.flushTimer = null
  }
  private startLoops() {
    this.stopLoops()
    this.syncTimer = setInterval(() => this.syncNow(), 8000)
    this.hbTimer = setInterval(() => this.heartbeat(), 15000)
    this.cmdTimer = setInterval(() => this.pollCommands(), 8000)
    this.flushTimer = setInterval(() => this.flushPlayback(), 6000)
    this.heartbeat()
    setTimeout(() => this.pollCommands(), 1500)
  }

  private devHeaders(json = false): Record<string, string> {
    const h: Record<string, string> = { Authorization: `Bearer ${this.device?.deviceToken || ''}` }
    if (json) h['Content-Type'] = 'application/json'
    return h
  }
  private async devFetch(path: string, init: RequestInit = {}): Promise<Response> {
    let res: Response
    try {
      res = await fetch('/api/v1' + path, { ...init, headers: { ...(init.headers || {}), ...this.devHeaders(!!init.body) }, cache: 'no-store' })
    } catch {
      throw new Error('Network unavailable.')
    }
    if (res.status === 401) return this.handleUnauthorized(res)
    return res
  }
  private async handleUnauthorized(res: Response): Promise<never> {
    let code = '', message = ''
    try { const data = await res.json(); code = data?.error?.code || ''; message = data?.error?.message || '' } catch { /* no body */ }
    this.unpairLocal(message || (code === 'DEVICE_UNPAIRED' ? 'This screen was unpaired from the dashboard. Pair it again to continue.' : 'Device credential rejected. Pair this screen again.'))
    throw new UnauthorizedError(code || 'DEVICE_UNAUTHORIZED')
  }
  unpairLocal(notice: string | null) {
    this.stopLoops(); this.stopPairing()
    this.device = null; this.manifest = null; this.manifestHash = null; this.generation = 0; this.pendingApplied = null; this.lastError = null
    this.playbackQueue = []
    for (const url of this.assetUrls.values()) { try { URL.revokeObjectURL(url) } catch { /* ignore */ } }
    this.assetUrls.clear()
    lsSet(LS_DEVICE, null); lsSet(LS_MANIFEST, null)
    this.setState({ paired: false, screen: null, manifest: null, generation: 0, manifestHash: null, syncError: null, assetCount: 0, cacheBytes: 0, pendingApply: false, notice, pairing: null })
    this.createPairing()
  }

  // ---------- cache + activation ----------
  private activeAssetBytes(): number {
    if (!this.manifest) return 0
    return Object.values(this.manifest.assets || {}).reduce((s, a) => s + (Number(a.sizeBytes) || 0), 0)
  }
  private revokeUrls() { for (const url of this.assetUrls.values()) { try { URL.revokeObjectURL(url) } catch { /* ignore */ } } this.assetUrls.clear() }
  private async rebuildAssetUrls(target?: Manifest | null) {
    const manifest = target === undefined ? this.manifest : target
    if (!manifest) { this.revokeUrls(); return }
    // Keep existing object URLs for assets that are still in the release so the
    // current slide does not reload on every manifest check.
    const keep = new Set(Object.keys(manifest.assets || {}))
    for (const [id, url] of [...this.assetUrls]) {
      if (keep.has(id)) continue
      try { URL.revokeObjectURL(url) } catch { /* ignore */ }
      this.assetUrls.delete(id)
    }
    for (const asset of Object.values(manifest.assets || {})) {
      if (this.assetUrls.has(asset.id)) continue
      try {
        const rec = await idbGet<CacheRecord>(asset.id)
        if (rec && rec.sha256 === asset.sha256.toLowerCase() && rec.blob) this.assetUrls.set(asset.id, URL.createObjectURL(rec.blob))
      } catch { /* missing or unreadable record */ }
    }
  }
  private async cleanupCache(keep: Set<string>, includeCurrentAssets = true): Promise<{ removed: number; freedBytes: number }> {
    let removed = 0; let freedBytes = 0
    try {
      const keys = await idbKeys()
      for (const key of keys) {
        if (keep.has(key)) continue
        const rec = await idbGet<CacheRecord>(key).catch(() => undefined)
        await idbDelete(key)
        const url = this.assetUrls.get(key)
        if (url) { try { URL.revokeObjectURL(url) } catch { /* ignore */ } this.assetUrls.delete(key) }
        removed++; freedBytes += Number(rec?.sizeBytes) || 0
      }
    } catch { /* storage unavailable */ }
    if (includeCurrentAssets && this.manifest) {
      this.setState({ assetCount: this.assetUrls.size, cacheBytes: this.activeAssetBytes() })
    }
    return { removed, freedBytes }
  }
  private async ensureAsset(asset: AssetRef): Promise<void> {
    const sha = String(asset.sha256 || '').toLowerCase()
    const existing = await idbGet<CacheRecord>(asset.id).catch(() => undefined)
    if (existing && existing.sha256 === sha && existing.blob) {
      if (!this.assetUrls.has(asset.id)) this.assetUrls.set(asset.id, URL.createObjectURL(existing.blob))
      return
    }
    const res = await this.devFetch(`/device/assets/${encodeURIComponent(asset.id)}`)
    if (!res.ok) throw new Error(`“${asset.name || asset.id}” could not be downloaded (HTTP ${res.status}).`)
    const blob = await res.blob()
    if (Number(asset.sizeBytes) > 0 && blob.size !== Number(asset.sizeBytes)) throw new Error(`“${asset.name || asset.id}” size mismatch (expected ${asset.sizeBytes} bytes, received ${blob.size}).`)
    const buf = await blob.arrayBuffer()
    const digest = await sha256Hex(buf)
    if (digest !== sha) throw new Error(`“${asset.name || asset.id}” failed SHA-256 verification.`)
    const rec: CacheRecord = { sha256: sha, mime: asset.mime || blob.type || 'application/octet-stream', sizeBytes: blob.size, blob, savedAt: new Date().toISOString() }
    try { await idbPut(asset.id, rec) } catch { throw new Error('Local storage is full or unavailable; free space and try again.') }
    const old = this.assetUrls.get(asset.id)
    if (old) { try { URL.revokeObjectURL(old) } catch { /* ignore */ } }
    this.assetUrls.set(asset.id, URL.createObjectURL(blob))
  }
  private async activateManifest(manifest: Manifest, manifestHash: string, generation: number) {
    this.manifest = manifest; this.manifestHash = manifestHash; this.generation = generation
    lsSet(LS_MANIFEST, { manifest, manifestHash, generation, screen: { id: manifest.screen.id } })
    await this.rebuildAssetUrls(manifest)
    await this.cleanupCache(new Set(Object.keys(manifest.assets || {})), false)
    this.setState({ manifest, generation, manifestHash, assetCount: this.assetUrls.size, cacheBytes: this.activeAssetBytes() })
  }
  private async sendSyncEvent(ev: { eventUuid: string; generation: number; phase: string; status: string; error?: string }) {
    try {
      await this.devFetch('/device/sync-events', { method: 'POST', body: JSON.stringify({ events: [{ ...ev, reportedAt: new Date().toISOString() }] }) })
    } catch (e) { if (e instanceof UnauthorizedError) throw e /* other failures are retried on next sync */ }
  }
  private async retryPendingApplied(): Promise<boolean> {
    if (!this.pendingApplied || !this.device) return true
    const p = this.pendingApplied
    try {
      const res = await fetch('/api/v1/device/applied', { method: 'POST', headers: this.devHeaders(true), body: JSON.stringify({ generation: p.generation, manifestHash: p.manifestHash, appliedAt: new Date().toISOString() }) })
      if (res.status === 401) { await this.handleUnauthorized(res) }
      if (res.ok) { this.pendingApplied = null; this.setState({ pendingApply: false }); return true }
      if (res.status === 409) { this.pendingApplied = null; this.setState({ pendingApply: false }); return true }
      return false
    } catch { return false }
  }

  // ---------- sync ----------
  async syncNow(): Promise<boolean> {
    if (!this.device) return false
    if (this.syncing) { this.syncQueued = true; return false }
    this.syncing = true; this.setState({ syncing: true })
    let ok = false
    try {
      await this.doSync()
      ok = true; this.lastError = null
      this.setState({ lastSyncAt: new Date().toISOString(), syncError: null })
    } catch (e: any) {
      if (!(e instanceof UnauthorizedError)) { const msg = e?.message || 'Sync failed.'; this.lastError = msg; this.setState({ syncError: msg }) }
    } finally {
      this.syncing = false; this.setState({ syncing: false })
      if (this.syncQueued) { this.syncQueued = false; setTimeout(() => this.syncNow(), 300) }
    }
    return ok
  }
  private async doSync() {
    const headers: Record<string, string> = {}
    if (this.manifestHash) headers['If-None-Match'] = `"${this.manifestHash}"`
    const res = await this.devFetch('/device/manifest', { headers })
    if (res.status === 304) { await this.rebuildAssetUrls(); await this.retryPendingApplied(); return }
    const data = await res.json().catch(() => null)
    if (!res.ok) throw new Error(data?.error?.message || `Manifest request failed (HTTP ${res.status}).`)
    if (!data || data.status === 'waiting') return // no content published yet
    const manifest = data.manifest as Manifest
    if (!manifest || manifest.schema !== MANIFEST_SCHEMA) throw new Error('Unsupported manifest schema. Update the player app.')
    const hash = String(data.manifestHash || '')
    const generation = Number(data.generation) || 0
    if (generation === this.generation && hash === this.manifestHash && this.manifest) {
      await this.rebuildAssetUrls(); await this.retryPendingApplied(); return
    }
    await this.sendSyncEvent({ eventUuid: uuid(), generation, phase: 'downloading', status: 'ok' })
    try {
      for (const asset of Object.values(manifest.assets || {})) await this.ensureAsset(asset)
    } catch (e: any) {
      if (e instanceof UnauthorizedError) throw e
      const msg = e?.message || 'Download or verification failed on device.'
      await this.sendSyncEvent({ eventUuid: uuid(), generation, phase: 'failed', status: 'error', error: msg })
      throw new Error(msg)
    }
    await this.sendSyncEvent({ eventUuid: uuid(), generation, phase: 'verified', status: 'ok' })
    await this.activateManifest(manifest, hash, generation)
    this.pendingApplied = { generation, manifestHash: hash }
    this.setState({ pendingApply: true, lastSyncAt: new Date().toISOString(), syncError: null })
    this.lastError = null
    await this.retryPendingApplied()
  }

  // ---------- heartbeat ----------
  private async heartbeat() {
    if (!this.device) return
    try {
      if (this.pendingApplied) await this.retryPendingApplied()
      let freeBytes: number | null = null
      try { const est = await (navigator as any).storage?.estimate?.(); if (est && est.quota) freeBytes = Math.max(0, est.quota - (est.usage || 0)) } catch { /* not supported */ }
      const info = this.platformInfo()
      const res = await this.devFetch('/device/heartbeat', {
        method: 'POST',
        body: JSON.stringify({
          deviceTime: new Date().toISOString(), state: this.syncing ? 'syncing' : this.playback.state,
          currentItem: this.playback.currentItem, activeSource: this.playback.activeSource,
          freeBytes, cacheBytes: this.state.cacheBytes, appVersion: APP_VERSION, platform: info.platform, model: info.model, osVersion: info.osVersion,
          width: Math.round(window.screen?.width || 0), height: Math.round(window.screen?.height || 0),
          syncing: this.syncing, syncOk: !this.syncing && !this.lastError && !this.pendingApplied, syncError: this.syncing ? this.lastError : (this.lastError || null),
          pendingGeneration: this.pendingApplied?.generation || null,
        }),
      })
      const data = await res.json().catch(() => null)
      if (res.ok && data) {
        const desired = Number(data.desiredGeneration) || 0
        if (desired && desired !== this.generation) this.syncNow()
        if (Number(data.commandsPending) > 0) this.pollCommands()
      }
    } catch (e) { if (!(e instanceof UnauthorizedError)) { /* offline; next heartbeat retries */ } }
  }

  // ---------- commands ----------
  async pollCommands() {
    if (!this.device || this.pollsInFlight) return
    this.pollsInFlight = true
    try {
      const res = await this.devFetch('/device/commands')
      const data = await res.json().catch(() => null)
      const commands: any[] = Array.isArray(data?.commands) ? data.commands : []
      for (const c of commands) {
        let out: { ok: boolean; result?: any; message?: string }
        try { out = await this.runCommand(c) } catch (e: any) { out = { ok: false, message: e?.message || 'Command failed.' } }
        try { await this.devFetch(`/device/commands/${encodeURIComponent(c.id)}/result`, { method: 'POST', body: JSON.stringify(out) }) } catch { /* reported on next poll? command stays accepted */ }
        this.setState({ commandsHandled: this.state.commandsHandled + 1 })
      }
    } catch { /* offline */ } finally { this.pollsInFlight = false }
  }
  private async runCommand(c: any): Promise<{ ok: boolean; result?: any; message?: string }> {
    switch (c.action) {
      case 'sync_now': {
        const ok = await this.syncNow()
        return ok ? { ok: true, result: { message: 'Sync completed.' } } : { ok: false, message: this.state.syncError || 'Sync could not start (another sync is running).' }
      }
      case 'restart_player': {
        setTimeout(() => { try { location.reload() } catch { /* ignore */ } }, 500)
        return { ok: true, result: { message: 'Player app reloading.' } }
      }
      case 'clear_cache': {
        const keep = new Set(this.manifest ? Object.keys(this.manifest.assets || {}) : [])
        const r = await this.cleanupCache(keep)
        return { ok: true, result: { removedFiles: r.removed, freedBytes: r.freedBytes, message: `Removed ${r.removed} unused file(s). Active release files are kept.` } }
      }
      case 'request_logs': {
        return {
          ok: true,
          result: {
            message: 'Diagnostics attached.',
            diagnostics: {
              appVersion: APP_VERSION, screen: this.device?.screen, userAgent: navigator.userAgent, online: navigator.onLine,
              generation: this.generation, manifestHash: this.manifestHash, assetCount: this.state.assetCount, cacheBytes: this.state.cacheBytes,
              lastSyncAt: this.state.lastSyncAt, lastError: this.lastError || this.state.syncError, pendingApply: !!this.pendingApplied,
              playback: this.playback, queueLength: this.playbackQueue.length,
            },
          },
        }
      }
      default: return { ok: false, message: `Unsupported command “${c.action}”.` }
    }
  }

  // ---------- playback events (batched) ----------
  pushPlaybackEvent(ev: { itemType: string; itemLabel: string; eventType: 'started' | 'ended'; startedAt?: string | null; endedAt?: string | null }) {
    this.playbackQueue.push({ ...ev, generation: this.generation })
    if (this.playbackQueue.length > 500) this.playbackQueue.splice(0, this.playbackQueue.length - 500)
    if (this.playbackQueue.length >= 25) this.flushPlayback()
  }
  async flushPlayback() {
    if (!this.device || this.playbackQueue.length === 0) return
    const batch = this.playbackQueue.slice(0, 100)
    try {
      const res = await this.devFetch('/device/playback-events', { method: 'POST', body: JSON.stringify({ events: batch }) })
      if (res.ok) this.playbackQueue.splice(0, batch.length)
    } catch { /* keep queued for later */ }
  }
}

export const core = new PlayerCore()
