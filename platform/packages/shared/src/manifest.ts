import type { ScheduleRule } from './schedule.ts'
import type { Scene, MenuData, AssetRef, Fit } from './scene.ts'

export const MANIFEST_SCHEMA = 'vf-manifest/1'

export type PlaylistEntry =
  | { id: string; type: 'image' | 'video'; assetId: string; durationMs: number; trimStartMs?: number; trimEndMs?: number; fit?: Fit }
  | { id: string; type: 'design'; designVersionId: string; durationMs: number }
  | { id: string; type: 'menu'; menuVersionId: string; durationMs: number }

export type PlaylistData = {
  id: string
  versionId: string
  versionNo: number
  name: string
  orientation: 'landscape' | 'portrait'
  transition: 'cut' | 'fade'
  entries: PlaylistEntry[]
}

export type Manifest = {
  schema: typeof MANIFEST_SCHEMA
  generation: number
  releaseId: string
  releaseVersion: number
  issuedAt: string
  screen: { id: string; name: string; orientation: 'landscape' | 'portrait'; locationName: string }
  defaultPlaylist: PlaylistData | null
  schedules: { id: string; name: string; rule: ScheduleRule; playlist: PlaylistData }[]
  designs: Record<string, Scene>
  menus: Record<string, MenuData>
  playlists: Record<string, PlaylistData>
  assets: Record<string, AssetRef>
  audioPolicy: { mode: 'video_only' | 'mute_all'; volume: number }
  config: { orientation: 'landscape' | 'portrait'; orientationMode: 'fixed' | 'auto' | 'landscape' | 'portrait' }
}

export type DeviceHeartbeat = {
  deviceTime: string
  state: string
  appliedGeneration: number
  currentItem?: { type: string; label: string; startedAt: string } | null
  activeSource?: string | null
  freeBytes?: number | null
  cacheBytes?: number | null
  appVersion?: string
  manifestHash?: string | null
  width?: number | null
  height?: number | null
  platform?: string
  model?: string | null
  osVersion?: string | null
}
