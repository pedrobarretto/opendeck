import type { KeyView, Notice } from '../core/contracts.ts'
import { drawGlyph, icons, noticeGlyphs, type Glyph } from './icons.ts'
import type { Weight } from './metrics.ts'
import { black, faint, ink, line, soft, toneColor } from './palette.ts'
import { clean, escapeXml, fitBlock, fitLine, lineHeight, truncate, widthOf } from './text.ts'

/** Keys are laid out on a 144 unit square, whatever size they are rendered at. */
export const unit = 144
export const fontFamily = 'IBM Plex Sans Condensed'

const left = 11
const right = unit - 11
const width = right - left
const top = 11
const bottom = unit - 11
const capHeight = 0.698
/** 1/9 of the key. Nothing is ever set smaller. */
const smallest = 16

const n = (value: number) => String(Math.round(value * 100) / 100)

const span = (size: number, weight: Weight, fill: string) => `font-size="${n(size)}" font-weight="${weight}" fill="${fill}"`

// Kerning is off so digits stay in their columns and widths match the metrics table.
const text = (content: string, x: number, baseline: number, size: number, weight: Weight, fill: string) =>
  content ? `<text x="${n(x)}" y="${n(baseline)}" font-family="${fontFamily}" font-kerning="none" ${span(size, weight, fill)}>${escapeXml(content)}</text>` : ''

const rect = (x: number, y: number, w: number, h: number, r: number, paint: string) =>
  `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(r)}" ${paint}/>`

const words = {
  loading: 'Loading',
  stale: 'Old data',
  empty: 'Nothing',
  denied: 'No access',
  unconfigured: 'Set up',
  error: 'Failed',
} satisfies Record<Notice, string>

const noticeColor = {
  loading: soft,
  stale: soft,
  empty: soft,
  denied: toneColor.warn,
  unconfigured: toneColor.accent,
  error: toneColor.bad,
} satisfies Record<Notice, string>

/** Stands in for the icon when something runs but the view names no icon. */
const lamp: Glyph = { solid: 'M4.5 12a7.5 7.5 0 1 0 15 0a7.5 7.5 0 1 0-15 0Z' }

type Area = { from: number; to: number }

type Mark = { glyph: Glyph; x: number; y: number; size: number; color: string; live: 'on' | 'was' | undefined }

/** A running thing lights its icon like a pressed keycap; when the data is old, only the outline is left. */
const mark = ({ glyph, x, y, size, color, live }: Mark) => {
  if (!live) return drawGlyph(glyph, { x, y, size, color })
  const inset = size * 0.17
  const cap = live === 'on'
    ? rect(x, y, size, size, size * 0.24, `fill="${color}"`)
    : rect(x + 1.25, y + 1.25, size - 2.5, size - 2.5, size * 0.22, `fill="none" stroke="${color}" stroke-width="2.5"`)
  return cap + drawGlyph(glyph, { x: x + inset, y: y + inset, size: size - inset * 2, color: live === 'on' ? black : color, stroke: 2.8 })
}

const bearing = (glyph: Glyph, size: number) => (glyph.bearing ?? 0) * size / 24

const drawBadge = (value: string, color: string) => {
  if (!value) return { svg: '', width: 0 }
  const size = 18
  const label = truncate(value, 700, 46 / size)
  const inner = widthOf(label, 700) * size
  const w = Math.max(25, inner + 12)
  return {
    svg: rect(right - w, top - 1, w, 25, 6, `fill="${color}"`) + text(label, right - w / 2 - inner / 2, top + 17.8, size, 700, black),
    width: w + 6,
  }
}

const quantity = /^[+\-−]?\d[\d.,]*(?:%| ?°?\p{L}{0,3})(?: \d[\d.,]*\p{L}{1,3})?$/u
const longClock = /^(\d+:\d\d)(:\d\d)$/

/** Splits units and seconds from the number that matters; they are set smaller beside it. */
const valueRuns = (value: string) => {
  const clock = longClock.exec(value)
  if (clock) return [{ text: clock[1] ?? '', minor: false }, { text: clock[2] ?? '', minor: true }]
  if (!quantity.test(value)) return [{ text: value, minor: false }]
  return value.split(/(%| ?°?\p{L}+ ?)/u).filter(Boolean).map((run) => ({ text: run, minor: !/\d/.test(run) }))
}

const minorScale = 0.62

const drawValue = (value: string, area: Area, room: number, color: string, minorColor: string) => {
  const height = area.to - area.from
  const runs = valueRuns(value)
  const em = runs.reduce((sum, run) => sum + widthOf(run.text, 700) * (run.minor ? minorScale : 1), 0)
  const size = Math.floor(Math.min(68, (height - 6) / capHeight, room / em))
  if (size >= 32 || !value.includes(' ')) {
    if (size >= 22) {
      const baseline = area.from + (height + size * capHeight) / 2
      const spans = runs.map((run) => `<tspan ${span(run.minor ? Math.max(smallest, size * minorScale) : size, 700, run.minor ? minorColor : color)}>${escapeXml(run.text)}</tspan>`)
      // Large glyphs carry visible side bearing; pull them back onto the margin.
      return `<text x="${n(left - size * 0.04)}" y="${n(baseline)}" xml:space="preserve" font-family="${fontFamily}" font-kerning="none">${spans.join('')}</text>`
    }
  }
  return drawBlock(value, area, { room, max: 32, min: 19, color, align: 'middle' })
}

const drawBlock = (value: string, area: Area, { max, min, color, align, room = width }: { room?: number; max: number; min: number; color: string; align: 'middle' | 'end' }) => {
  const height = area.to - area.from
  const { size, lines } = fitBlock(value, { width: room, height, max, min, weight: 700 })
  const used = (lines.length - 1) * size * lineHeight + size * capHeight
  const first = (align === 'middle' ? area.from + (height - used) / 2 : area.to - used) + size * capHeight
  return lines.map((row, index) => text(row, left, first + index * size * lineHeight, size, 700, color)).join('')
}

const drawProgress = (progress: number, y: number, color: string, old: boolean) => {
  const h = 9
  const filled = Math.min(1, Math.max(0, progress)) * width
  // Zero is an empty track; anything above it shows at least a stub.
  const fill = filled === 0 ? 0 : Math.max(h, filled)
  const rest = width - fill - (fill ? 4 : 0)
  const paint = old ? `fill="none" stroke="${color}" stroke-width="2"` : `fill="${color}"`
  const bar = fill && (old ? rect(left + 1, y + 1, fill - 2, h - 2, 2, paint) : rect(left, y, fill, h, 3, paint))
  return `${bar || ''}${rest > 3 ? rect(right - rest, y, rest, h, Math.min(3, rest / 2), `fill="${line}"`) : ''}`
}

/** More points than pixels only cost time. */
const sparkPoints = 200

const drawSpark = (all: (number | null)[], area: Area & { x: number }, color: string, old: boolean) => {
  const pad = 4
  // Halved, so the distance between two extreme values stays finite.
  const points = all.slice(-sparkPoints).map((point) => (point === null ? null : point / 2))
  const real = points.filter((point) => point !== null)
  const low = Math.min(...real)
  const range = Math.max(...real) - low
  const x = (index: number) => points.length < 2 ? right - pad : area.x + 2 + index * (right - area.x - 2 - pad) / (points.length - 1)
  const y = (point: number) => {
    const share = range === 0 ? 0.5 : (point - low) / range
    return area.to - pad - share * (area.to - area.from - pad * 2)
  }
  const runs: { index: number; point: number }[][] = [[]]
  points.forEach((point, index) => {
    if (point === null) runs.push([])
    else runs.at(-1)?.push({ index, point })
  })
  const drawn = runs.filter((run) => run.length > 0)
  const lines = drawn.map((run) =>
    run.length === 1
      ? run.map((only) => `<circle cx="${n(x(only.index))}" cy="${n(y(only.point))}" r="2.6" fill="${color}"/>`).join('')
      : `<polyline points="${run.map((spot) => `${n(x(spot.index))},${n(y(spot.point))}`).join(' ')}" fill="none" stroke="${color}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"${old ? ' stroke-dasharray="1 6"' : ''}/>`)
  // Missing samples sit on the floor as faint ticks: no data, not a low value.
  const gaps = points.flatMap((point, index) => point === null ? [rect(x(index) - 1.5, area.to - 3, 3, 3, 0, `fill="${faint}"`)] : [])
  const last = points.at(-1)
  const head = typeof last === 'number' && !old ? `<circle cx="${n(x(points.length - 1))}" cy="${n(y(last))}" r="4" fill="${ink}"/>` : ''
  return lines.join('') + gaps.join('') + head
}

/** A solid label under a value that is still on screen but is not a normal reading. */
const drawStrip = (notice: Notice, detail: string, y: number) => {
  const color = noticeColor[notice]
  const short = notice === 'stale' ? 'Old' : words[notice]
  // The state is never cut to make room for the detail.
  const both = `${short} · ${detail}`
  const { size, text: label } = fitLine(detail && widthOf(both, 700) * smallest <= width - 28 ? both : words[notice], { width: width - 28, max: 18, min: smallest, weight: 700 })
  return rect(left - 3, y, width + 6, 26, 6, `fill="${color}"`)
    + drawGlyph(noticeGlyphs[notice], { x: left + 2, y: y + 4, size: 18, color: black, stroke: 2.8 })
    + text(label, left + 25, y + 13 + size * capHeight / 2, size, 700, black)
}

/** The state takes the place of the value: its own silhouette, then its name. */
const drawNotice = (notice: Notice, detail: string, area: Area) => {
  const color = noticeColor[notice]
  if (widthOf(detail, 500) * smallest > width) {
    // A long hint needs two lines, so the shape moves beside the word.
    const from = area.from + 1
    const word = fitLine(words[notice], { width: width - 34, max: 22, min: smallest, weight: 700 })
    const { size, lines } = fitBlock(detail, { width, height: 40, max: 19, min: smallest, weight: 500 })
    return drawGlyph(noticeGlyphs[notice], { x: left, y: from, size: 28, color, stroke: 2.4 })
      + text(word.text, left + 34, from + 14 + word.size * capHeight / 2, word.size, 700, ink)
      + lines.map((row, index) => text(row, left, bottom - 2 - (lines.length - 1 - index) * size * lineHeight, size, 500, soft)).join('')
  }
  const hint = detail && fitLine(detail, { width, max: 19, min: smallest, weight: 500 })
  const wordLine = hint ? bottom - 24 : bottom - 1
  const room = wordLine - 24 * capHeight - area.from
  const size = Math.min(48, room - 9)
  return drawGlyph(noticeGlyphs[notice], { x: left - bearing(noticeGlyphs[notice], size), y: area.from + (room - size) / 2 - 1, size, color, stroke: 2.2 })
    + text(words[notice], left, wordLine, 24, 700, ink)
    + (hint ? text(hint.text, left, bottom - 1, hint.size, 500, soft) : '')
}

const finite = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value)

/** Everything on the key except its black background. */
export const keyBody = (view: KeyView) => {
  const label = clean(view.label)
  const value = clean(view.value)
  const detail = clean(view.detail)
  const old = view.notice === 'stale'
  const color = old ? soft : toneColor[view.tone ?? 'neutral']
  const live = view.live ? (old ? 'was' : 'on') : undefined
  const chosen: Glyph | undefined = view.icon ? icons[view.icon] : live && lamp
  const badge = drawBadge(clean(view.badge), color)
  const spark = view.spark?.map((point) => finite(point) ? point : null)
  const hasSpark = spark?.some((point) => point !== null) ?? false
  const hasProgress = finite(view.progress)

  // Nothing to read: this is a button, so the icon and its name fill the key.
  if (!value && !view.notice && !hasSpark && !hasProgress) {
    const under = detail && fitLine(detail, { width, max: 19, min: smallest, weight: 500 })
    const floor = under ? bottom - 25 : bottom - 1
    const big = 54
    return badge.svg
      + (chosen ? mark({ glyph: chosen, x: live ? left : left - bearing(chosen, big), y: label || under ? top + 2 : (unit - big) / 2, size: big, color, live }) : '')
      + (label ? drawBlock(label, { from: chosen ? top + big + 12 : badge.svg ? top + 30 : top, to: floor }, { max: chosen ? 25 : 34, min: 19, color: view.tone === 'muted' ? soft : ink, align: chosen ? 'end' : 'middle' }) : '')
      + (under ? text(under.text, left, bottom - 1, under.size, 500, soft) : '')
  }

  const markSize = live ? 27 : 22
  // Beside a badge a cut name says less than the whole one, so the plain icon gives way.
  const crowded = badge.width > 0 && !live && widthOf(label, 500) * smallest > width - badge.width - markSize - 6
  const glyph = crowded ? undefined : chosen
  const labelX = glyph ? left + markSize + 6 : left
  const labelRoom = right - badge.width - labelX
  const title = label && labelRoom > 24 ? fitLine(label, { width: labelRoom, max: 20, min: smallest, weight: 500 }) : undefined
  const header = badge.svg
    + (glyph ? mark({ glyph, x: left, y: top + 11.5 - markSize / 2, size: markSize, color, live }) : '')
    + (title ? text(title.text, labelX, top + 11.5 + title.size * capHeight / 2, title.size, 500, soft) : '')
  const from = header ? top + 33 : top

  if (view.notice && !value) return header + drawNotice(view.notice, detail, { from, to: bottom })

  // Stack the supporting parts from the bottom; the value takes what is left.
  let floor = bottom
  let support = ''
  if (finite(view.progress)) {
    support += drawProgress(view.progress, floor - 9, color, old)
    floor -= 17
  }
  if (view.notice) {
    support += drawStrip(view.notice, detail, floor - 25)
    floor -= 32
  } else if (detail) {
    const row = fitLine(detail, { width, max: 20, min: smallest, weight: 500 })
    support += text(row.text, left, floor - 1, row.size, 500, soft)
    floor -= 23
  }
  let room = width
  if (spark && hasSpark) {
    const height = Math.min(38, (floor - from) * 0.42)
    if (!value) support += drawSpark(spark, { x: left, from, to: floor }, color, old)
    else if (floor - from - height >= 30) {
      support += drawSpark(spark, { x: left, from: floor - height, to: floor }, color, old)
      floor -= height + 6
    } else {
      // Too little height left to stack them: the line moves beside the value, which stays large.
      room = width * 0.62
      const middle = (from + floor) / 2
      support += drawSpark(spark, { x: left + room + 6, from: middle - 15, to: middle + 15 }, color, old)
    }
  }
  const loud = view.tone === 'bad' || view.tone === 'warn'
  const valueColor = old ? faint : view.tone === 'muted' ? soft : loud ? color : ink
  return header + support + (value ? drawValue(value, { from, to: floor }, room, valueColor, old ? faint : loud ? color : soft) : '')
}

export const keySvg = (view: KeyView) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${unit}" height="${unit}" viewBox="0 0 ${unit} ${unit}">${rect(0, 0, unit, unit, 0, `fill="${black}"`)}${keyBody(view)}</svg>`
