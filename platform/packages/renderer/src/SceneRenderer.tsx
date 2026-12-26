import React, { useEffect, useRef, useState } from 'react'
import {
  formatMoney, FONT_STACKS,
  type Scene, type SceneLayer, type MenuData, type MenuItemData, type BindingField,
} from '../../shared/src/index.ts'

export type RendererProps = {
  scene: Scene
  menus?: Record<string, MenuData>
  getAssetUrl?: (assetId: string) => string | null
}

function fontFamily(name?: string): string {
  return FONT_STACKS[name || 'Inter'] || FONT_STACKS.Inter
}

function resolveBinding(layer: SceneLayer, menus: Record<string, MenuData>): { text: string; unavailable: boolean; missing: boolean } | null {
  const b = layer.binding
  if (!b) return null
  const menu = menus[b.menuVersionId]
  const item = menu?.items.find((i) => i.id === b.itemId)
  if (!menu || !item) return { text: layer.text || 'Missing product', unavailable: false, missing: true }
  const field: BindingField = b.field || 'name'
  const price = formatMoney(item.priceMinor, menu.currency)
  const unavailable = !item.available
  let text = item.name
  if (field === 'price') text = price
  else if (field === 'name_price') text = `${item.name}  ·  ${price}`
  else if (field === 'availability') text = unavailable ? menu.unavailableLabel : 'Available'
  if (unavailable && field !== 'availability') text = `${text} · ${menu.unavailableLabel}`
  return { text, unavailable, missing: false }
}

function MenuBlock({ layer, menus }: { layer: SceneLayer; menus: Record<string, MenuData> }) {
  const menu = layer.menuVersionId ? menus[layer.menuVersionId] : undefined
  if (!menu) {
    return <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'rgba(255,255,255,.55)', border: '3px dashed rgba(255,255,255,.3)', borderRadius: 18, fontSize: 36, fontFamily: fontFamily('Inter') }}>Link a menu to show live items</div>
  }
  const items = menu.items.filter((it) =>
    (!layer.categoryIds || layer.categoryIds.length === 0 || layer.categoryIds.includes(it.categoryId)) &&
    (!layer.itemIds || layer.itemIds.length === 0 || layer.itemIds.includes(it.id)) &&
    (it.available || menu.unavailablePolicy !== 'hide'))
  const columns = Math.min(4, Math.max(1, layer.columns || 1))
  const groups = menu.categories
    .map((c) => ({ category: c, items: items.filter((i) => i.categoryId === c.id) }))
    .filter((g) => g.items.length > 0)
  // Deterministic balanced split of groups across columns.
  const cols: typeof groups[] = Array.from({ length: columns }, () => [])
  const weights = Array.from({ length: columns }, () => 0)
  for (const g of groups) {
    let minIdx = 0
    for (let i = 1; i < columns; i++) if (weights[i] < weights[minIdx]) minIdx = i
    cols[minIdx].push(g)
    weights[minIdx] += g.items.length + 1.5
  }
  const accent = layer.accentColor || '#f5b942'
  const baseFont = Math.max(18, Math.round((layer.fontSize || 30)))
  const gap = layer.rowGap ?? 18
  return (
    <div style={{ width: '100%', height: '100%', overflow: 'hidden', display: 'flex', flexDirection: 'column', fontFamily: fontFamily('Inter') }}>
      {layer.title ? <div style={{ fontSize: Math.round(baseFont * 1.25), fontWeight: 700, marginBottom: 14, color: layer.color || '#fff' }}>{layer.title}</div> : null}
      <div style={{ display: 'flex', gap: Math.round(baseFont * 1.4), flex: 1, minHeight: 0 }}>
        {cols.map((col, ci) => (
          <div key={ci} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: gap + 8 }}>
            {col.map((g) => (
              <div key={g.category.id}>
                <div style={{ fontSize: Math.round(baseFont * 0.82), textTransform: 'uppercase', letterSpacing: 2, fontWeight: 700, color: accent, marginBottom: gap * 0.5, borderBottom: `2px solid ${accent}33`, paddingBottom: 6 }}>{g.category.name}</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap }}>
                  {g.items.map((it) => <MenuRow key={it.id} item={it} menu={menu} layer={layer} baseFont={baseFont} accent={accent} />)}
                </div>
              </div>
            ))}
            {col.length === 0 ? <div style={{ opacity: 0.4, fontSize: baseFont }}>No items selected</div> : null}
          </div>
        ))}
      </div>
    </div>
  )
}

function MenuRow({ item, menu, layer, baseFont, accent }: { item: MenuItemData; menu: MenuData; layer: SceneLayer; baseFont: number; accent: string }) {
  const unavailable = !item.available
  const label = menu.unavailableLabel
  const strike = unavailable && menu.unavailablePolicy === 'strike'
  const dim = unavailable && menu.unavailablePolicy === 'dim'
  const showImage = layer.showImage && item.imageAssetId
  return (
    <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start', opacity: dim ? 0.5 : 1, breakInside: 'avoid' }}>
      {showImage ? <div style={{ width: Math.round(baseFont * 2.2), height: Math.round(baseFont * 2.2), borderRadius: 12, background: 'rgba(255,255,255,.12)', flexShrink: 0 }} /> : null}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'baseline' }}>
          <span style={{ fontSize: baseFont, fontWeight: 600, color: layer.color || '#fff', textDecoration: strike ? 'line-through' : 'none', lineHeight: 1.2 }}>{item.name}</span>
          {layer.showPrice !== false ? (
            <span style={{ fontSize: baseFont, fontWeight: 700, color: unavailable ? '#9aa5b5' : accent, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', textDecoration: strike ? 'line-through' : 'none' }}>{formatMoney(item.priceMinor, menu.currency)}</span>
          ) : null}
        </div>
        {layer.showDescription && item.description ? (
          <div style={{ fontSize: Math.round(baseFont * 0.68), color: layer.color ? `${layer.color}bb` : 'rgba(255,255,255,.72)', marginTop: 3, lineHeight: 1.3 }}>{item.description}</div>
        ) : null}
        {unavailable ? (
          <div style={{ display: 'inline-block', marginTop: 4, fontSize: Math.round(baseFont * 0.6), fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: '#ffd7d7', background: 'rgba(180,35,53,.35)', border: '1px solid rgba(255,150,150,.5)', padding: '2px 10px', borderRadius: 999 }}>{label}</div>
        ) : null}
      </div>
    </div>
  )
}

export function SceneRenderer({ scene, menus = {}, getAssetUrl }: RendererProps) {
  const bg = scene.background?.type === 'gradient'
    ? `linear-gradient(135deg, ${scene.background.color}, ${scene.background.color2 || scene.background.color})`
    : scene.background?.color || '#000'
  return (
    <div style={{ width: scene.width, height: scene.height, position: 'relative', overflow: 'hidden', background: bg }}>
      {(scene.layers || []).map((layer) => {
        if (layer.hidden) return null
        const common: React.CSSProperties = {
          position: 'absolute', left: layer.x, top: layer.y, width: layer.w, height: layer.h,
          opacity: layer.opacity ?? 1, transform: layer.rotation ? `rotate(${layer.rotation}deg)` : undefined,
        }
        if (layer.type === 'shape') {
          return <div key={layer.id} style={{ ...common, background: layer.fill || '#ffffff', borderRadius: layer.radius ?? 0, border: layer.strokeWidth ? `${layer.strokeWidth}px solid ${layer.stroke || '#fff'}` : undefined }} />
        }
        if (layer.type === 'image') {
          const url = layer.assetId && getAssetUrl ? getAssetUrl(layer.assetId) : null
          return (
            <div key={layer.id} style={{ ...common, borderRadius: layer.radius ?? 0, overflow: 'hidden', background: 'rgba(255,255,255,.08)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {url ? <img src={url} alt={layer.name || ''} style={{ width: '100%', height: '100%', objectFit: layer.fit || 'cover', display: 'block' }} draggable={false} /> : <span style={{ color: 'rgba(255,255,255,.6)', fontSize: 28, fontFamily: fontFamily('Inter') }}>No image</span>}
            </div>
          )
        }
        if (layer.type === 'menu') {
          return <div key={layer.id} style={common}><MenuBlock layer={layer} menus={menus} /></div>
        }
        // text
        const bound = resolveBinding(layer, menus)
        const text = bound ? bound.text : (layer.text || '')
        const justify = layer.valign === 'middle' ? 'center' : layer.valign === 'bottom' ? 'flex-end' : 'flex-start'
        return (
          <div key={layer.id} style={{ ...common, display: 'flex', alignItems: justify, overflow: 'hidden' }}>
            <div style={{
              width: '100%', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
              fontFamily: fontFamily(layer.fontFamily), fontSize: layer.fontSize || 48, fontWeight: layer.fontWeight || 400,
              color: layer.color || '#ffffff', textAlign: layer.align || 'left', lineHeight: layer.lineHeight || 1.15,
              letterSpacing: layer.letterSpacing ?? 0,
              textDecoration: bound?.unavailable ? 'line-through' : undefined,
              opacity: bound?.missing ? 0.65 : 1,
            }}>{text}</div>
          </div>
        )
      })}
    </div>
  )
}

/** Fits a scene into the parent box, preserving aspect ratio, and updates on resize. */
export function ScaledScene({ scene, menus, getAssetUrl, mode = 'contain', background = '#000' }: RendererProps & { mode?: 'contain' | 'cover'; background?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => setBox({ w: el.clientWidth, h: el.clientHeight })
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const scale = box.w > 0 && box.h > 0 ? (mode === 'cover' ? Math.max(box.w / scene.width, box.h / scene.height) : Math.min(box.w / scene.width, box.h / scene.height)) : 0
  return (
    <div ref={ref} style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', background }}>
      {scale > 0 ? (
        <div style={{ position: 'absolute', left: '50%', top: '50%', width: scene.width, height: scene.height, transform: `translate(-50%, -50%) scale(${scale})`, transformOrigin: 'center center' }}>
          <SceneRenderer scene={scene} menus={menus} getAssetUrl={getAssetUrl} />
        </div>
      ) : null}
    </div>
  )
}
