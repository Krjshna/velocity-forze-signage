// Original Velocity Forze templates. Placeholder content only; customers customise before publishing.
import { uid, type Scene, type SceneLayer } from '../../../packages/shared/src/index.ts'

export type TemplateDef = {
  id: string; title: string; category: 'menu' | 'promo' | 'announcement' | 'frame'; orientation: 'landscape' | 'portrait'
  description: string; build: (opts: { menuVersionId?: string }) => Scene
}

function base(orientation: 'landscape' | 'portrait', bg: string, bg2: string): Scene {
  return {
    schema: 'vf-scene/1',
    width: orientation === 'landscape' ? 1920 : 1080,
    height: orientation === 'landscape' ? 1080 : 1920,
    background: { type: 'gradient', color: bg, color2: bg2 },
    layers: [],
  }
}
function text(partial: Partial<SceneLayer>): SceneLayer {
  return { id: uid('t'), type: 'text', x: 100, y: 100, w: 800, h: 120, text: 'Text', fontSize: 72, fontFamily: 'Space Grotesk', fontWeight: 700, color: '#ffffff', align: 'left', valign: 'middle', lineHeight: 1.15, ...partial } as SceneLayer
}
function rect(partial: Partial<SceneLayer>): SceneLayer {
  return { id: uid('s'), type: 'shape', x: 100, y: 100, w: 400, h: 12, fill: '#f5b942', radius: 6, ...partial } as SceneLayer
}

export const TEMPLATES: TemplateDef[] = [
  {
    id: 'menu-board-dark', title: 'Menu Board — Midnight', category: 'menu', orientation: 'landscape',
    description: 'Dark navy menu board with a gold accent, header and two-column menu block.',
    build: ({ menuVersionId }) => {
      const s = base('landscape', '#0a1224', '#14264a')
      s.layers = [
        rect({ x: 96, y: 84, w: 120, h: 10, fill: '#f5b942' }),
        text({ x: 96, y: 112, w: 1100, h: 120, text: 'OUR MENU', fontSize: 92, fontFamily: 'Space Grotesk', fontWeight: 700, letterSpacing: 4 }),
        text({ x: 96, y: 232, w: 900, h: 48, text: 'Freshly prepared · Dine in & takeaway', fontSize: 32, fontFamily: 'Inter', fontWeight: 400, color: '#9fb3d1' }),
        { id: uid('m'), type: 'menu', name: 'Menu block', x: 96, y: 320, w: 1728, h: 660, menuVersionId: menuVersionId || '', columns: 2, showDescription: true, showImage: false, showPrice: true, accentColor: '#f5b942', rowGap: 22 } as SceneLayer,
      ]
      return s
    },
  },
  {
    id: 'menu-portrait-light', title: 'Menu Board — Warm Paper (Portrait)', category: 'menu', orientation: 'portrait',
    description: 'Light portrait menu board for vertical screens and standees.',
    build: ({ menuVersionId }) => {
      const s = base('portrait', '#fbf6ee', '#f3e7d3')
      s.layers = [
        rect({ x: 72, y: 92, w: 110, h: 10, fill: '#b4532a' }),
        text({ x: 72, y: 120, w: 936, h: 130, text: 'TODAY’S MENU', fontSize: 88, fontFamily: 'Georgia', fontWeight: 700, color: '#2a1a12' }),
        { id: uid('m'), type: 'menu', name: 'Menu block', x: 72, y: 290, w: 936, h: 1500, menuVersionId: menuVersionId || '', columns: 1, showDescription: true, showImage: false, showPrice: true, accentColor: '#b4532a', rowGap: 22 } as SceneLayer,
        text({ x: 72, y: 1810, w: 936, h: 48, text: 'Prices in INR · Taxes as applicable', fontSize: 26, fontFamily: 'Inter', fontWeight: 400, color: '#7a6455' }),
      ]
      return s
    },
  },
  {
    id: 'promo-bold-offer', title: 'Promo — Bold Offer', category: 'promo', orientation: 'landscape',
    description: 'High-contrast promotional slide. Add your own photo and offer text.',
    build: () => {
      const s = base('landscape', '#12234a', '#2456d6')
      s.layers = [
        rect({ x: 0, y: 0, w: 700, h: 1080, fill: '#f5b942' }),
        text({ x: 88, y: 250, w: 540, h: 260, text: '20%\nOFF', fontSize: 170, fontFamily: 'Space Grotesk', fontWeight: 700, color: '#0a1224', align: 'left', lineHeight: 1.0 }),
        text({ x: 88, y: 600, w: 540, h: 120, text: 'On all lunch combos', fontSize: 44, fontFamily: 'Inter', fontWeight: 600, color: '#0a1224' }),
        text({ x: 800, y: 280, w: 1000, h: 110, text: 'Weekday Lunch', fontSize: 84, fontFamily: 'Space Grotesk', fontWeight: 700 }),
        text({ x: 800, y: 410, w: 1000, h: 140, text: 'Monday to Friday · 12:00 to 15:00', fontSize: 40, fontFamily: 'Inter', fontWeight: 400, color: '#cfe0ff' }),
        text({ x: 800, y: 640, w: 1000, h: 200, text: 'Add a photo from your Media Library, or keep this text slide.', fontSize: 34, fontFamily: 'Inter', fontWeight: 400, color: '#cfe0ff' }),
      ]
      return s
    },
  },
  {
    id: 'announcement-clean', title: 'Announcement — Clean', category: 'announcement', orientation: 'landscape',
    description: 'Simple centred announcement for hours, events or notices.',
    build: () => {
      const s = base('landscape', '#101b30', '#1c3057')
      s.layers = [
        text({ x: 200, y: 380, w: 1520, h: 150, text: 'We are open', fontSize: 108, fontFamily: 'Space Grotesk', fontWeight: 700, align: 'center' }),
        text({ x: 200, y: 550, w: 1520, h: 100, text: 'Every day · 11:00 AM to 11:00 PM', fontSize: 48, fontFamily: 'Inter', fontWeight: 400, color: '#b8c9e6', align: 'center' }),
        rect({ x: 860, y: 700, w: 200, h: 8, fill: '#4f8cff' }),
      ]
      return s
    },
  },
  {
    id: 'photo-frame-portrait', title: 'Photo Frame (Portrait)', category: 'frame', orientation: 'portrait',
    description: 'Full-bleed portrait frame for food photography with a caption band.',
    build: () => {
      const s = base('portrait', '#000000', '#000000')
      s.layers = [
        text({ x: 60, y: 1680, w: 960, h: 110, text: 'Chef’s Special', fontSize: 68, fontFamily: 'Space Grotesk', fontWeight: 700, align: 'center' }),
        text({ x: 60, y: 1790, w: 960, h: 60, text: 'Ask our staff for today’s dish', fontSize: 34, fontFamily: 'Inter', fontWeight: 400, color: '#d7dce6', align: 'center' }),
      ]
      return s
    },
  },
]

export const MENU_LAYOUTS: Record<string, { label: string; description: string }> = {
  'classic-dark': { label: 'Classic Dark', description: 'Navy background with gold prices.' },
  'warm-light': { label: 'Warm Paper', description: 'Cream background with terracotta accents.' },
  'minimal-mono': { label: 'Minimal Mono', description: 'Black and white, typography only.' },
}
