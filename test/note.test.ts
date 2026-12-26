import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test, type TestContext } from 'node:test'
import { promisify } from 'node:util'
import { buildHelper } from '../scripts/build-helper.ts'
import type { Io } from '../src/core/contracts.ts'
import { closeNote, fillPattern, note, noteState, openNote } from '../src/widgets/note.ts'
import { fakeIo, missing, now } from './meeting/fixture.ts'

const options = note.options.parse({ label: 'Idea' })

/** Plays the native panel: renews its state file and answers requests. */
const withPanel = async (t: TestContext, results: Partial<Record<string, string>> = {}) => {
  const launches: string[][] = []
  const words: string[] = []
  let running = false
  const io = await fakeIo(t, async (args) => {
    if (args[0] !== 'note') return '{"version":1}'
    launches.push(args)
    running = true
    await writeFile(state.panel, args[2] ?? '')
    return ''
  })
  const state = noteState(options, io)
  const answer = async () => {
    const files = await readdir(state.folder).catch(() => [])
    for (const file of files.filter((name) => /^request-[^.]+$/.test(name))) {
      if (!running) return
      const word = await readFile(join(state.folder, file), 'utf8')
      await rm(join(state.folder, file))
      words.push(word)
      const result = results[word] ?? 'done'
      await writeFile(join(state.folder, file.replace('request', 'answer')), result)
      if (word !== 'focus' && result === 'done') {
        running = false
        await rm(state.panel)
      }
    }
  }
  let turn = Promise.resolve()
  const timer = setInterval(() => (turn = turn.then(answer)), 10)
  t.after(() => clearInterval(timer))
  return { io, state, launches, words }
}
const act = async (name: string, io: Io) => note.actions?.[name]?.({ options, io, reading: { state: 'loading' } })
const valueOf = async (raw: typeof options, io: Io) => {
  const reading = await note.load(raw, io)
  return reading.state === 'ready' ? reading.value : reading.state
}

test('patterns', () => {
  assert.equal(fillPattern('{year}-{month} notes.md', now), '2026-01 notes.md')
  assert.equal(fillPattern('## {time} {label}', now), '## 12:00')
  assert.equal(fillPattern('### {date} {label} {other}', now, 'Idea'), '### 2026-01-05 Idea {other}')
})

test('options refuse paths in the file name and relative folders', () => {
  for (const bad of [{ file: '../x.md' }, { file: 'x.txt' }, { folder: 'notes' }, { heading: 'a\nb' }]) {
    assert.equal(note.options.safeParse(bad).success, false, JSON.stringify(bad))
  }
  assert.equal(note.options.safeParse({ folder: '~/Notes', dictation: { do: 'open', target: 'example://dictate' } }).success, true)
})

test('the panel gets a finished heading and file, and save waits for its answer', async (t) => {
  const { io, state, launches, words } = await withPanel(t)
  await act('open', io)
  assert.deepEqual(launches, [[
    'note', '--draft', state.draft, '--title', 'Idea', '--into', join(io.dataDir, 'notes', '2026-01-05.md'), '--heading', '## 12:00 Idea',
  ]])
  assert.deepEqual(await valueOf(options, io), { open: true, draft: false })
  await act('save', io)
  assert.deepEqual([words, await readdir(state.folder)], [['save'], []])
  assert.equal((await stat(state.folder)).mode & 0o777, 0o700)
  await assert.rejects(closeNote('save', options, io), /not open/)
})

test('a save that did not happen is never reported as done', async (t) => {
  for (const [result, message] of [['failed', /Not saved/], ['empty', /Nothing to save/]] as const) {
    const { io } = await withPanel(t, { save: result })
    await openNote(options, io)
    await assert.rejects(closeNote('save', options, io), message)
    assert.deepEqual(await valueOf(options, io), { open: true, draft: false })
  }
})

test('two decks that save at once get one answer each, and only one succeeds', async (t) => {
  const { io } = await withPanel(t)
  await openNote(options, io)
  const results = await Promise.allSettled([closeNote('save', options, io, 300), closeNote('save', options, io, 300)])
  assert.deepEqual(results.map(({ status }) => status).sort(), ['fulfilled', 'rejected'])
})

test('a second open brings the panel forward, and another note does not borrow it', async (t) => {
  const { io, launches, words } = await withPanel(t)
  const other = { ...options, folder: join(io.dataDir, 'other') }
  await openNote(options, io)
  await openNote(options, io)
  await assert.rejects(openNote(other, io), /Another note/)
  assert.deepEqual([launches.length, words], [1, ['focus', 'focus']])
  assert.notEqual(noteState(other, io).draft, noteState(options, io).draft)
  assert.deepEqual(await valueOf(other, io), { open: false, draft: false })
  await assert.rejects(closeNote('save', other, io), /not open/)
})

test('two notes opened at the same moment: the one without the panel is told', async (t) => {
  const io = await fakeIo(t, async () => {
    const state = noteState(options, io)
    await writeFile(state.panel, state.draft)
    return ''
  })
  await assert.rejects(openNote({ ...options, folder: join(io.dataDir, 'other') }, io), /Another note/)
})

test('a panel that is gone or silent is reported', async (t) => {
  const io = await fakeIo(t, async () => '')
  const state = noteState(options, io)
  await assert.rejects(openNote(options, io, 60), /did not open/)
  await writeFile(state.panel, state.draft)
  await assert.rejects(closeNote('save', options, io, 60), /does not answer/)
  assert.deepEqual(await readdir(state.folder), ['panel'])
  const old = new Date(Date.now() - 10_000)
  await utimes(state.panel, old, old)
  assert.deepEqual(await valueOf(options, io), { open: false, draft: false })
})

test('a draft is shown, and one that cannot be read is left alone', async (t) => {
  const { io, state, launches } = await withPanel(t)
  await mkdir(state.folder, { recursive: true })
  await writeFile(state.draft, 'Synthetic note')
  assert.equal(note.view(await note.load(options, io), { options, now }).detail, 'Draft kept')
  await chmod(state.draft, 0o000)
  await assert.rejects(openNote(options, io), /cannot be read/)
  assert.equal(launches.length, 0)
})

test('helper missing', async (t) => {
  const io = await fakeIo(t, async () => { throw missing() })
  assert.deepEqual(await note.load(options, io), { state: 'unconfigured', hint: 'No helper app' })
  await assert.rejects(openNote(options, io), { code: 'ENOENT' })
})

test('page keys', () => {
  const page = (isOpen: boolean, raw: unknown = {}) =>
    note.page?.({ state: 'ready', value: { open: isOpen, draft: false }, at: now }, { options: note.options.parse(raw), now }) ?? []
  assert.deepEqual(page(false).map(({ view }) => view.label), ['Note'])
  assert.deepEqual(page(true).map(({ view }) => view.label), ['Dictate', 'Save', 'Cancel'])
  assert.equal(page(true)[0]?.view.notice, 'unconfigured')
  assert.deepEqual(page(true, { dictation: { do: 'hotkey', keys: 'control+option+space', app: 'example.other' } })[0]?.tap, {
    do: 'hotkey', keys: 'control+option+space', app: 'keys.opendeck.helper',
  })
  assert.deepEqual(page(true)[1]?.tap, { do: 'run', action: 'save', next: 'back' })
  const stale = note.view({ state: 'stale', value: { open: false, draft: true }, at: now, reason: 'x' }, { options, now })
  assert.deepEqual([stale.notice, stale.detail], ['stale', '12:00'])
})

// ---- The native half. `append` is what Save in the panel runs, without the window.

let dir = ''
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'opendeck-note-'))
  await buildHelper(dir, [process.arch === 'arm64' ? 'arm64' : 'x86_64'])
}, { timeout: 180_000 })
after(() => rm(dir, { recursive: true, force: true }))

const append = async (text: string | Uint8Array, into: string, heading = '## 12:00 Idea') => {
  const draft = join(dir, 'draft.md')
  await writeFile(draft, text)
  const { stdout } = await promisify(execFile)(join(dir, 'OpenDeck Helper.app/Contents/MacOS/OpenDeck Helper'), ['append', '--draft', draft, '--heading', heading, '--into', into])
  const left = await readFile(draft).then((data) => data.length, () => undefined)
  return { reply: JSON.parse(stdout), left }
}

test('entries go to the end after one blank line, equal ones included, and other content stays', async () => {
  const into = join(dir, 'new folder', 'notes.md')
  assert.deepEqual(await append(' a\r\nb \n', into), { reply: { saved: true }, left: undefined })
  await append('same', into)
  await append('same', into, '')
  assert.equal(await readFile(into, 'utf8'), '## 12:00 Idea\n\na\nb\n\n## 12:00 Idea\n\nsame\n\nsame\n')
  assert.equal((await stat(into)).mode & 0o777, 0o600)
  for (const [before, gap] of [['# Mine', '\n\n'], ['# Mine\n', '\n'], ['# Mine\n\n', '']] as const) {
    await writeFile(into, before)
    await append('é', into, 'x')
    assert.equal(await readFile(into, 'utf8'), `${before}${gap}x\n\né\n`)
  }
})

test('a note that cannot be saved stays in the draft', async () => {
  const locked = join(dir, 'locked')
  await mkdir(locked, { mode: 0o500 })
  assert.deepEqual(await append('keep', join(locked, 'notes.md')), { reply: { error: 'not-saved' }, left: 4 })
  assert.deepEqual(await append(new Uint8Array([0xff, 0xfe, 0xff]), join(dir, 'x.md')), { reply: { error: 'no-draft' }, left: 3 })
})
