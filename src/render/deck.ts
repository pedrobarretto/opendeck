import type { KeyView } from '../core/contracts.ts'
import { fontFamily, keyBody, unit } from './key.ts'
import { clean, escapeXml, fitBlock, lineHeight } from './text.ts'

export type DeckKey = KeyView | { native: string } | null

export const deckColumns = 5
export const deckRows = 3
const gap = 22
const edge = 34
export const deckWidth = edge * 2 + deckColumns * unit + (deckColumns - 1) * gap
export const deckHeight = edge * 2 + deckRows * unit + (deckRows - 1) * gap

// Grey, centred and boxed: nothing OpenDeck draws looks like this.
const nativeKey = (name: string) => {
  const { size, lines } = fitBlock(clean(name) || 'Key', { width: 108, height: 72, max: 22, min: 17, weight: 500 })
  const first = 62 - ((lines.length - 1) * size * lineHeight) / 2 + size * 0.35
  const row = (content: string, y: number, fontSize: number, fill: string) =>
    `<text x="72" y="${y.toFixed(1)}" text-anchor="middle" font-family="${fontFamily}" font-size="${fontSize}" font-weight="500" fill="${fill}">${escapeXml(content)}</text>`
  return `<rect width="${unit}" height="${unit}" fill="#24252A"/>`
    + lines.map((content, index) => row(content, first + index * size * lineHeight, size, '#B4B6BE')).join('')
    + row('host app', 126, 16, '#7F828C')
}

const face = (key: DeckKey | undefined) => {
  if (!key) return ''
  return 'native' in key ? nativeKey(key.native) : keyBody(key)
}

export const deckSvg = (keys: DeckKey[]) => {
  const cells = Array.from({ length: deckColumns * deckRows }, (_, index) => {
    const x = edge + (index % deckColumns) * (unit + gap)
    const y = edge + Math.floor(index / deckColumns) * (unit + gap)
    // The bezel is drawn over the face so its rounded opening crops the corners.
    return `<g transform="translate(${x} ${y})"><rect width="${unit}" height="${unit}" fill="#000"/>${face(keys[index])}`
      + `<path d="M-6 -6H150V150H-6ZM14 0A14 14 0 0 0 0 14V130A14 14 0 0 0 14 144H130A14 14 0 0 0 144 130V14A14 14 0 0 0 130 0Z" fill="#141416" fill-rule="evenodd"/>`
      + `<rect x="-1.5" y="-1.5" width="147" height="147" rx="15.5" fill="none" stroke="#34353A" stroke-width="3"/></g>`
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${deckWidth}" height="${deckHeight}" viewBox="0 0 ${deckWidth} ${deckHeight}"><rect width="${deckWidth}" height="${deckHeight}" rx="30" fill="#141416"/>${cells.join('')}</svg>`
}
