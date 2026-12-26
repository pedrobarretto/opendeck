import { initWasm, Resvg } from '@resvg/resvg-wasm'
import type { KeyView } from '../core/contracts.ts'
import { loadAsset } from './assets.ts'
import { deckColumns, deckSvg, deckWidth, type DeckKey } from './deck.ts'
import { fontFamily, keySvg, unit } from './key.ts'

export { assetNames, assetSource, loadAsset } from './assets.ts'
export { keySvg } from './key.ts'
export type { DeckKey } from './deck.ts'

let starting: Promise<void> | undefined
let fonts: Uint8Array[] | undefined

const start = async (assetsDir?: string) => {
  const [wasm, ...fontFiles] = await Promise.all([
    loadAsset('resvg.wasm', assetsDir),
    loadAsset('fonts/IBMPlexSansCondensed-Medium.ttf', assetsDir),
    loadAsset('fonts/IBMPlexSansCondensed-Bold.ttf', assetsDir),
  ])
  await initWasm(wasm)
  fonts = fontFiles
}

/** Safe to call many times. A failed start can be tried again. */
export const initRenderer = ({ assetsDir }: { assetsDir?: string } = {}) =>
  starting ??= start(assetsDir).catch((error: unknown) => {
    starting = undefined
    throw error
  })

/** Any SVG to PNG at a pixel width, with the bundled fonts only. */
export const renderSvg = (svg: string, width: number): Uint8Array => {
  if (!fonts) throw new Error('Call initRenderer() before rendering.')
  const renderer = new Resvg(svg, {
    fitTo: { mode: 'width', value: width },
    font: { fontBuffers: fonts, defaultFontFamily: fontFamily },
  })
  // wasm memory is not garbage collected.
  try {
    const image = renderer.render()
    try {
      return image.asPng()
    } finally {
      image.free()
    }
  } finally {
    renderer.free()
  }
}

export const renderKey = (view: KeyView, { size = unit }: { size?: number } = {}) => renderSvg(keySvg(view), size)

/** A whole 5×3 deck, row by row from the top. `size` is the width of one key in pixels. */
export const renderDeck = (keys: DeckKey[], { size = unit }: { size?: number } = {}) => {
  if (keys.length > deckColumns * 3) throw new Error(`A deck has 15 keys, got ${keys.length}.`)
  return renderSvg(deckSvg(keys), Math.round(deckWidth * size / unit))
}
