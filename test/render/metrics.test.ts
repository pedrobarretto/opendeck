import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { glyphWidths } from '../../src/render/metrics.ts'

/** Reads just enough of a TrueType file to look up advance widths. */
const readWidths = (file: Buffer) => {
  const tables = new Map(Array.from({ length: file.readUInt16BE(4) }, (_, index) => {
    const at = 12 + index * 16
    return [file.toString('latin1', at, at + 4), file.readUInt32BE(at + 8)] as const
  }))
  const table = (name: string) => {
    const at = tables.get(name)
    assert.ok(at !== undefined, `font has a ${name} table`)
    return at
  }
  assert.equal(file.readUInt16BE(table('head') + 18), 1000)
  const longMetrics = file.readUInt16BE(table('hhea') + 34)
  const cmap = table('cmap')
  const format4 = Array.from({ length: file.readUInt16BE(cmap + 2) }, (_, index) => cmap + file.readUInt32BE(cmap + 8 + index * 8))
    .find((at) => file.readUInt16BE(at) === 4)
  assert.ok(format4 !== undefined)
  const doubled = file.readUInt16BE(format4 + 6)
  const glyphOf = (code: number) => {
    for (let offset = 0; offset < doubled; offset += 2) {
      if (file.readUInt16BE(format4 + 14 + offset) < code) continue
      const starts = format4 + 16 + doubled
      const first = file.readUInt16BE(starts + offset)
      if (first > code) return 0
      const delta = file.readUInt16BE(starts + doubled + offset)
      const rangeAt = starts + doubled * 2 + offset
      const range = file.readUInt16BE(rangeAt)
      if (range === 0) return (code + delta) & 0xffff
      const glyph = file.readUInt16BE(rangeAt + range + (code - first) * 2)
      return glyph && (glyph + delta) & 0xffff
    }
    return 0
  }
  return (char: string) => {
    const glyph = glyphOf(char.codePointAt(0) ?? 0)
    return glyph && file.readUInt16BE(table('hmtx') + Math.min(glyph, longMetrics - 1) * 4)
  }
}

for (const [weight, name] of [[500, 'Medium'], [700, 'Bold']] as const) {
  test(`width table matches the bundled ${name} font`, async () => {
    const width = readWidths(await readFile(new URL(`../../assets/fonts/IBMPlexSansCondensed-${name}.ttf`, import.meta.url)))
    const wrong = [...glyphWidths[weight]].filter(([char, expected]) => width(char) !== expected)
    assert.deepEqual(wrong, [])
  })

  test(`${name} digits are tabular`, () => {
    assert.equal(new Set([...'0123456789'].map((digit) => glyphWidths[weight].get(digit))).size, 1)
  })
}
