// Scene document model for the Design Studio and the shared renderer.
export const SCENE_SCHEMA = 'vf-scene/1'

export type Fit = 'cover' | 'contain' | 'fill'
export type BindingField = 'name' | 'price' | 'name_price' | 'availability'

export type SceneBinding = { menuVersionId: string; itemId: string; field: BindingField }

export type SceneLayer = {
  id: string
  type: 'text' | 'shape' | 'image' | 'menu'
  name?: string
  x: number
  y: number
  w: number
  h: number
  opacity?: number
  rotation?: number
  locked?: boolean
  hidden?: boolean
  // text
  text?: string
  fontSize?: number
  fontFamily?: string
  fontWeight?: number
  color?: string
  align?: 'left' | 'center' | 'right'
  valign?: 'top' | 'middle' | 'bottom'
  lineHeight?: number
  letterSpacing?: number
  binding?: SceneBinding | null
  // shape
  fill?: string
  radius?: number
  stroke?: string
  strokeWidth?: number
  // image
  assetId?: string
  fit?: Fit
  // menu block
  menuVersionId?: string
  categoryIds?: string[]
  itemIds?: string[]
  columns?: number
  showDescription?: boolean
  showImage?: boolean
  showPrice?: boolean
  title?: string
  accentColor?: string
  rowGap?: number
}

export type Scene = {
  schema: typeof SCENE_SCHEMA
  width: number
  height: number
  background: { type: 'color' | 'gradient'; color: string; color2?: string }
  layers: SceneLayer[]
}

export const ORIENTATIONS: Record<string, { label: string; width: number; height: number }> = {
  landscape: { label: 'Landscape 1920×1080', width: 1920, height: 1080 },
  portrait: { label: 'Portrait 1080×1920', width: 1080, height: 1920 },
}

export const FONT_STACKS: Record<string, string> = {
  'Inter': "'Inter', system-ui, sans-serif",
  'Space Grotesk': "'Space Grotesk', system-ui, sans-serif",
  'Georgia': 'Georgia, serif',
  'Arial': 'Arial, Helvetica, sans-serif',
  'Impact': "Impact, 'Arial Black', sans-serif",
}

export function emptyScene(orientation: 'landscape' | 'portrait'): Scene {
  const o = ORIENTATIONS[orientation] || ORIENTATIONS.landscape
  return {
    schema: SCENE_SCHEMA,
    width: o.width,
    height: o.height,
    background: { type: 'gradient', color: '#0b1220', color2: '#182a4d' },
    layers: [],
  }
}

export function uid(prefix = 'l'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

export function validateScene(scene: Scene, orientation: 'landscape' | 'portrait'): string[] {
  const warnings: string[] = []
  if (!scene || scene.schema !== SCENE_SCHEMA) return ['Unsupported scene schema.']
  const o = ORIENTATIONS[orientation] || ORIENTATIONS.landscape
  if (scene.width !== o.width || scene.height !== o.height) warnings.push(`Canvas size does not match ${o.label}.`)
  if (scene.layers.length > 150) warnings.push('Very high layer count may be slow on TV devices.')
  const ids = new Set<string>()
  for (const layer of scene.layers) {
    if (ids.has(layer.id)) warnings.push(`Duplicate layer id ${layer.id}.`)
    ids.add(layer.id)
    if (layer.w <= 0 || layer.h <= 0) warnings.push(`Layer "${layer.name || layer.id}" has zero size.`)
    if (layer.x + layer.w > scene.width + 1 || layer.y + layer.h > scene.height + 1 || layer.x < -1 || layer.y < -1) {
      warnings.push(`Layer "${layer.name || layer.id}" extends outside the canvas.`)
    }
    if (layer.type === 'image' && !layer.assetId) warnings.push(`Image layer "${layer.name || layer.id}" has no asset.`)
    if (layer.type === 'text' && layer.binding && !layer.binding.itemId) warnings.push(`Bound text layer "${layer.name || layer.id}" has no product selected.`)
    if (layer.type === 'menu' && !layer.menuVersionId) warnings.push(`Menu block "${layer.name || layer.id}" is not linked to a menu.`)
  }
  return warnings
}

export type MenuItemData = { id: string; name: string; description: string; priceMinor: number; available: boolean; imageAssetId: string | null; categoryId: string }
export type MenuCategoryData = { id: string; name: string }
export type MenuData = {
  menuVersionId: string
  menuId: string
  name: string
  title: string
  currency: string
  orientation: 'landscape' | 'portrait'
  template: string
  unavailablePolicy: 'strike' | 'dim' | 'hide'
  unavailableLabel: string
  categories: MenuCategoryData[]
  items: MenuItemData[]
}

export type AssetRef = { id: string; kind: 'image' | 'video' | 'audio'; sha256: string; sizeBytes: number; mime: string; name: string; width?: number | null; height?: number | null; durationMs?: number | null }
