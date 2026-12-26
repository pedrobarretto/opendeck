import type { IconName, Notice } from '../core/contracts.ts'

/** 24-grid path data. `line` is stroked, `solid` is filled. */
export type Glyph = {
  line?: string
  solid?: string
  /** Empty grid units left of the shape, removed when a large glyph must line up with text. */
  bearing?: number
}

const dot = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0Z`
const block = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}Z`

// Eight teeth: each one goes out, across and back in.
const cog = Array.from({ length: 32 }, (_, step) => {
  const angle = ((Math.floor(step / 4) * 45 + ([-14, -8.5, 8.5, 14][step % 4] ?? 0)) * Math.PI) / 180
  const reach = step % 4 === 1 || step % 4 === 2 ? 10.6 : 7.8
  return `${(12 + reach * Math.cos(angle)).toFixed(2)} ${(12 + reach * Math.sin(angle)).toFixed(2)}`
}).join('L')

const alert = { line: 'M12 4L21 19.5H3Z', solid: `${block(10.8, 9, 2.4, 5, 1)}${dot(12, 16.6, 1.4)}` }
const lock = { bearing: 3.5, line: 'M7.5 11V8a4.5 4.5 0 0 1 9 0V11', solid: block(4, 10.5, 16, 11, 2.5) }

export const icons = {
  agents: { line: `${block(3.5, 8, 17, 12, 3)}M12 8V4`, solid: `${dot(12, 3.4, 1.9)}${block(7.4, 11.5, 2.8, 5, 1.2)}${block(13.8, 11.5, 2.8, 5, 1.2)}` },
  quota: { line: 'M5.6 19A9 9 0 1 1 18.4 19M12 13L16 8.5', solid: dot(12, 13, 2.2) },
  note: { bearing: 3, line: 'M4.5 3.5H19.5V14L13.5 20.5H4.5ZM8.5 8.5H15.5M8.5 13H11.5', solid: 'M13 20.5V14H19.5Z' },
  players: { line: 'M2.5 20V18.5a5.5 5.5 0 0 1 11 0V20M16.5 13.4a5.3 5.3 0 0 1 5 5.1V20M15.5 4.2a3.6 3.6 0 0 1 0 6.6', solid: dot(8, 7.5, 4.2) },
  clock: { line: `${dot(12, 12, 9.2)}M12 6.8V12L15.8 14.4` },
  timer: { bearing: 3, line: `${dot(12, 14, 7.6)}M12 14V10M9 2.5H15M18.2 5.6L20 7.4` },
  play: { bearing: 5.5, solid: 'M6 4.2a1.4 1.4 0 0 1 2.1-1.2L20.4 10.8a1.4 1.4 0 0 1 0 2.4L8.1 21a1.4 1.4 0 0 1-2.1-1.2Z' },
  stop: { bearing: 3.5, solid: block(4, 4, 16, 16, 2.5) },
  pause: { bearing: 4, solid: `${block(4.5, 3.5, 5.5, 17, 1.6)}${block(14, 3.5, 5.5, 17, 1.6)}` },
  calendar: { line: `${block(3, 5, 18, 16, 2.5)}M8 2.5V6M16 2.5V6`, solid: `M3 5H21V10H3Z${block(12.6, 13, 4.6, 4.6, 1)}` },
  join: { line: 'M12.5 3.5H18.5a2 2 0 0 1 2 2V18.5a2 2 0 0 1-2 2H12.5M2.5 12H14M9.5 7L14.5 12L9.5 17' },
  mic: { bearing: 3.4, line: 'M4.8 11.5a7.2 7.2 0 0 0 14.4 0M12 18.7V22', solid: block(8, 1.8, 8, 13.6, 4) },
  camera: { solid: `${block(1.5, 5.5, 14, 13, 3)}M17 10.8L21 7.6a1 1 0 0 1 1.6 .8V15.6a1 1 0 0 1-1.6 .8L17 13.2Z` },
  record: { line: dot(12, 12, 9.2), solid: dot(12, 12, 4.8) },
  back: { line: 'M21 12H4M10.5 5L3.5 12L10.5 19' },
  more: { solid: `${dot(4.2, 12, 2.6)}${dot(12, 12, 2.6)}${dot(19.8, 12, 2.6)}` },
  chart: { solid: `${block(3, 13, 4.6, 8, 1.2)}${block(9.7, 8, 4.6, 13, 1.2)}${block(16.4, 3, 4.6, 18, 1.2)}` },
  alert,
  lock,
  gear: { solid: `M${cog}Z${dot(12, 12, 3.4)}` },
  check: { line: 'M3.5 12.8L9.3 18.5L20.5 6' },
  dictate: { line: 'M3 10V14M7.5 6.5V17.5M12 3V21M16.5 7.5V16.5M21 10.5V13.5' },
  save: { line: 'M12 2.8V14M7 9.5L12 14.5L17 9.5M3.5 15.5V20.5H20.5V15.5' },
  export: { line: 'M12 15V3.5M7 8L12 3L17 8M3.5 13V20.5H20.5V13' },
  star: { solid: 'M12 1.8L15.1 8.5L22.4 9.4L17 14.4L18.4 21.6L12 18L5.6 21.6L7 14.4L1.6 9.4L8.9 8.5Z' },
  list: { line: 'M9.5 5H21.5M9.5 12H21.5M9.5 19H17.5', solid: `${block(2, 3, 4, 4, 1)}${block(2, 10, 4, 4, 1)}${block(2, 17, 4, 4, 1)}` },
  app: { line: block(3, 3, 18, 18, 4), solid: block(7.5, 7.5, 9, 6, 1.5) },
} satisfies Record<IconName, Glyph>

/** Each data state has its own silhouette, so it reads without colour and before the word. */
export const noticeGlyphs = {
  loading: icons.more,
  stale: { line: 'M3.4 8.6A9.2 9.2 0 1 1 3 13.8M3 3.4V9H8.6M12 7V12.4L15.6 14.6' },
  empty: { line: 'M3 8V5.5A2.5 2.5 0 0 1 5.5 3H8M16 3H18.5A2.5 2.5 0 0 1 21 5.5V8M21 16V18.5A2.5 2.5 0 0 1 18.5 21H16M8 21H5.5A2.5 2.5 0 0 1 3 18.5V16' },
  denied: lock,
  unconfigured: { line: `${block(3, 3, 18, 18, 4)}M12 7.8V16.2M7.8 12H16.2` },
  error: { solid: 'M10.5 2.9a1.75 1.75 0 0 1 3 0L23 19.4a1.75 1.75 0 0 1-1.5 2.6H2.5A1.75 1.75 0 0 1 1 19.4ZM10.6 8.5L11 15H13L13.4 8.5ZM10.5 18.2a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0Z' },
} satisfies Record<Notice, Glyph>

const round = (value: number) => Math.round(value * 100) / 100

export const drawGlyph = (glyph: Glyph, { x, y, size, color, stroke = 2.4 }: { x: number; y: number; size: number; color: string; stroke?: number }) => {
  const line = glyph.line ? `<path d="${glyph.line}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"/>` : ''
  const solid = glyph.solid ? `<path d="${glyph.solid}" fill="${color}" fill-rule="evenodd"/>` : ''
  return `<g transform="translate(${round(x)} ${round(y)}) scale(${round(size / 24 * 100) / 100})">${line}${solid}</g>`
}
