import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const assetNames = ['resvg.wasm', 'fonts/IBMPlexSansCondensed-Medium.ttf', 'fonts/IBMPlexSansCondensed-Bold.ttf'] as const
export type AssetName = (typeof assetNames)[number]

/** Where an asset lives in a checkout. A build copies these files to `<assetsDir>/<name>`. */
export const assetSource = (name: AssetName) =>
  fileURLToPath(name === 'resvg.wasm'
    ? import.meta.resolve('@resvg/resvg-wasm/index_bg.wasm')
    : new URL(`../../assets/${name}`, import.meta.url))

export const loadAsset = (name: AssetName, assetsDir?: string) =>
  readFile(assetsDir === undefined ? assetSource(name) : join(assetsDir, name))
