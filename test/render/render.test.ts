import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { before, test } from 'node:test'
import { iconNames, notices, tones, type KeyView } from '../../src/core/contracts.ts'
import { writeIcons } from '../../scripts/icons.ts'
import { initRenderer, keySvg, renderDeck, renderKey } from '../../src/render/index.ts'
import { clean, truncate, widthOf } from '../../src/render/text.ts'

before(() => initRenderer())

const pngSize = (png: Uint8Array) => {
  const bytes = Buffer.from(png)
  assert.equal(bytes.toString('latin1', 1, 4), 'PNG')
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
}

const words = (svg: string) => [...svg.matchAll(/>([^<>]+)</g)].map((match) => match[1]).join('|')
const sizes = (svg: string) => [...svg.matchAll(/font-size="([\d.]+)"/g)].map((match) => Number(match[1]))

const full: KeyView = {
  icon: 'agents', label: 'Agents', value: '12', detail: '4 waiting', badge: '4',
  progress: 0.3, spark: [3, 5, null, 4, 8], tone: 'warn', live: true,
}

test('escapes markup in every text field', () => {
  const nasty = '<b>&"'
  for (const view of [{ label: nasty }, { value: nasty }, { value: '1', detail: nasty }, { value: '1', badge: nasty }, { notice: 'error', detail: nasty }] satisfies KeyView[]) {
    const svg = keySvg(view)
    assert.ok(!svg.includes('<b>'))
    assert.ok(svg.includes('&lt;b&gt;'))
    assert.deepEqual(pngSize(renderKey(view)), [144, 144])
  }
})

test('every notice has its own word and its own shape', () => {
  const drawn = notices.map((notice) => keySvg({ label: 'Quota', notice }))
  const plain = drawn.map((svg) => svg.replaceAll(/#[0-9A-F]{6}/gi, '#'))
  assert.equal(new Set(drawn.map(words)).size, notices.length)
  assert.equal(new Set(plain.map((svg) => [...svg.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]).join())).size, notices.length)
})

test('a missing value is never drawn as a number', () => {
  for (const notice of notices) assert.doesNotMatch(words(keySvg({ label: 'Quota', icon: 'quota', notice })), /\d/)
  assert.doesNotMatch(words(keySvg({ label: 'Quota', value: '', progress: Number.NaN })), /\d/)
})

test('a stale value stays and is marked as old', () => {
  const view: KeyView = { label: 'Quota', value: '68%', progress: 0.68, detail: '14:02', tone: 'good', live: true }
  const stale = keySvg({ ...view, notice: 'stale' })
  assert.match(words(stale), /68/)
  assert.match(words(stale), /Old · 14:02/)
  assert.doesNotMatch(words(keySvg(view)), /Old/)
})

test('a notice over a value is named in full even when the detail does not fit', () => {
  assert.match(words(keySvg({ value: '3', notice: 'denied', detail: 'a long explanation of what to do' })), /No access/)
})

test('long text is cut inside the key and never set below 1/9 of its height', () => {
  const long = 'Aktualisierungsbenachrichtigung für São João da Conceição '.repeat(3)
  for (const icon of [undefined, 'calendar'] as const) {
    for (const notice of [undefined, ...notices]) {
      for (const value of [undefined, long, '123,456,789,012', '1']) {
        const svg = keySvg({ icon, notice, value, label: long, detail: long, badge: long, live: true })
        assert.ok(sizes(svg).every((size) => size >= 16), svg)
        for (const [, x, size, weight, content] of svg.matchAll(/<text x="([\d.]+)"[^>]* font-size="([\d.]+)" font-weight="(500|700)"[^>]*>([^<]+)</g)) {
          const end = Number(x) + widthOf(content ?? '', weight === '700' ? 700 : 500) * Number(size)
          assert.ok(end <= 138, `${content} ends at ${end}`)
        }
      }
    }
  }
  assert.equal(truncate('Room 2 · North', 500, widthOf('Room 2 · N', 500)), 'Room 2…')
})

test('text keeps accents, drops emoji and marks letters it cannot draw', () => {
  assert.equal(clean('  Próxima\n ação – Größe  '), 'Próxima ação – Größe')
  assert.equal(clean('🎉 Party'), 'Party')
  assert.equal(clean('会議 A'), '?? A')
  assert.equal(clean('\u0000\ud800'), '')
})

test('odd numbers never reach the SVG', () => {
  const sparks = [[], [null], [1], [2, 2, 2], [Number.NaN, 1, Number.POSITIVE_INFINITY], [null, 1, null, 2]]
  for (const spark of sparks) {
    for (const progress of [undefined, -1, 0, 0.001, 0.98, 1, 7, Number.NaN, Number.POSITIVE_INFINITY]) {
      for (const notice of [undefined, 'stale'] as const) {
        for (const value of [undefined, '5']) {
          const svg = keySvg({ value, spark, progress, notice })
          assert.doesNotMatch(svg, /NaN|Infinity|undefined|(?:width|height|r|rx)="-/)
        }
      }
    }
  }
})

test('gaps split the history line', () => {
  assert.equal(keySvg({ spark: [1, 2, null, 3, 4] }).match(/<polyline/g)?.length, 2)
})

test('a clock keeps its size while its digits change', () => {
  assert.deepEqual(sizes(keySvg({ value: '12:05:33' })), sizes(keySvg({ value: '11:11:11' })))
})

test('every icon and tone renders, alone and in full', () => {
  for (const icon of iconNames) assert.deepEqual(pngSize(renderKey({ icon, label: icon })), [144, 144])
  for (const tone of tones) for (const notice of [undefined, ...notices]) assert.deepEqual(pngSize(renderKey({ ...full, tone, notice })), [144, 144])
  assert.deepEqual(pngSize(renderKey({})), [144, 144])
})

test('renders at the requested size', () => {
  for (const size of [72, 96, 256]) assert.deepEqual(pngSize(renderKey(full, { size })), [size, size])
})

test('text is really painted, so the fonts loaded', () => {
  assert.notDeepEqual(renderKey({ value: '1' }), renderKey({ value: '2' }))
})

test('previews a deck with native, unlit and missing keys', () => {
  const [width = 0, height = 0] = pngSize(renderDeck([{ native: 'Mail & <web>' }, null, full]))
  assert.ok(width > height)
  assert.throws(() => renderDeck(Array.from({ length: 16 }, () => null)), /15 keys/)
})

test('writes every manifest image at both sizes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'opendeck-icons-'))
  try {
    const found = await Promise.all((await writeIcons(dir)).map(async (file) => [file, pngSize(await readFile(join(dir, file)))[0]]))
    assert.deepEqual(Object.fromEntries(found), {
      'plugin.png': 72, 'plugin@2x.png': 144, 'category.png': 28, 'category@2x.png': 56,
      'action.png': 20, 'action@2x.png': 40, 'key.png': 72, 'key@2x.png': 144,
    })
  } finally {
    await rm(dir, { recursive: true })
  }
})

test('hostile sizes stay quick and finite', () => {
  const started = performance.now()
  const long = keySvg({ label: 'x'.repeat(50_000), value: 'word '.repeat(10_000), detail: 'y'.repeat(50_000), badge: 'z'.repeat(50_000) })
  const many = keySvg({ value: '1', spark: Array.from({ length: 200_000 }, (_, index) => index) })
  const extreme = keySvg({ value: '1', spark: [-1e308, 1e308] })
  assert.ok(performance.now() - started < 500)
  for (const svg of [long, many, extreme]) assert.doesNotMatch(svg, /NaN|Infinity/)
})
