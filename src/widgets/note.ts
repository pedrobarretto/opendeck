import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { effectSchema } from '../core/config.ts'
import { defineWidget, type Effect, type Io, type KeyView, type PageKey } from '../core/contracts.ts'
import { expandHome } from '../core/paths.ts'
import { clockTime, noticeDetail } from './notice.ts'

export const HELPER_ID = 'keys.opendeck.helper'
const NO_HELPER = 'No helper app'
const STEP_MS = 50
/** The open panel renews its state file every second. */
const PANEL_GONE_MS = 3000

export const noteOptions = z.strictObject({
  folder: z
    .string()
    .regex(/^(~\/|\/)/, 'Start with "~/" or "/".')
    .optional()
    .describe('Folder for the Markdown files. Defaults to a private folder of OpenDeck.'),
  file: z
    .string()
    .regex(/^[^/\\]+\.md$/, 'Use a file name that ends in .md, without folders.')
    .default('{date}.md')
    .describe('File name. {date}, {year}, {month} and {day} are filled in.'),
  heading: z.string().regex(/^[^\r\n]*$/, 'Use one line.').default('## {time} {label}').describe('{time}, {date}, {year}, {month}, {day} and {label} are filled in.'),
  label: z.string().regex(/^[^\r\n]*$/, 'Use one line.').max(40).optional().describe('Preset label, for example "Idea".'),
  dictation: effectSchema.optional().describe('Starts your dictation tool: { "do": "hotkey", "keys": "..." } or { "do": "open", "target": "..." }.'),
})
type NoteOptions = z.output<typeof noteOptions>

// ---- What the panel gets

const two = (value: number) => String(value).padStart(2, '0')

/** `{date}` and the like become the moment the note was opened. */
export const fillPattern = (pattern: string, at: number, label = '') => {
  const date = new Date(at)
  const [year, month, day] = [String(date.getFullYear()), two(date.getMonth() + 1), two(date.getDate())]
  const words: Record<string, string> = {
    year, month, day, label,
    date: `${year}-${month}-${day}`,
    time: clockTime(at),
  }
  return pattern.replace(/\{(\w+)\}/g, (whole, word: string) => words[word] ?? whole).trim()
}

export const isMissing = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ENOENT'

const orMissing = <T>(work: Promise<T>) =>
  work.catch((error: unknown) => {
    if (isMissing(error)) return undefined
    throw error
  })

/** Each destination has its own draft, so a draft never ends up in another file. */
export const noteState = ({ folder, file, label }: NoteOptions, io: Pick<Io, 'dataDir'>) => {
  const state = join(io.dataDir, 'note-panel')
  const into = expandHome(folder ?? join(io.dataDir, 'notes'))
  const id = createHash('sha256').update(JSON.stringify([into, file, label])).digest('hex').slice(0, 16)
  return { folder: state, into, draft: join(state, `draft-${id}.md`), panel: join(state, 'panel') }
}

// ---- Panel

/** The draft that the open panel edits, or undefined when none is open. */
const openDraft = async ({ panel }: ReturnType<typeof noteState>) => {
  const file = await orMissing(stat(panel))
  if (!file || Date.now() - file.mtimeMs > PANEL_GONE_MS) return undefined
  return orMissing(readFile(panel, 'utf8'))
}

const until = async <T>(check: () => Promise<T | undefined>, timeoutMs: number) => {
  for (let waited = 0; waited < timeoutMs; waited += STEP_MS) {
    const found = await check()
    if (found !== undefined) return found
    await new Promise((resolve) => setTimeout(resolve, STEP_MS))
  }
  return check()
}

/** Every request has its own file and gets its own answer, so two decks cannot take each other's. */
const ask = async (word: 'save' | 'cancel' | 'focus', { folder }: ReturnType<typeof noteState>, timeoutMs: number) => {
  const id = randomUUID()
  const [request, answer] = [join(folder, `request-${id}`), join(folder, `answer-${id}`)]
  await writeFile(request + '.new', word, { mode: 0o600 })
  // The rename keeps the panel from reading half a word.
  await rename(request + '.new', request)
  const said = await until(() => orMissing(readFile(answer, 'utf8')), timeoutMs)
  await Promise.all([rm(request, { force: true }), rm(answer, { force: true })])
  if (said === undefined) throw new Error('The note panel does not answer')
  return said
}

/** Opens the panel, or brings the open one forward. Resolves once it is on screen. */
export const openNote = async (options: NoteOptions, io: Io, timeoutMs = 5000) => {
  const state = noteState(options, io)
  const current = await openDraft(state)
  if (current !== undefined) {
    await ask('focus', state, timeoutMs)
    if (current !== state.draft) throw new Error('Another note is still open')
    return
  }
  await mkdir(state.folder, { recursive: true, mode: 0o700 })
  // The panel refuses it too, but only here can the reason reach the key.
  await orMissing(readFile(state.draft)).catch(() => {
    throw new Error('The draft cannot be read')
  })
  await io.helper([
    'note', '--draft', state.draft, '--title', options.label ?? 'Quick note',
    '--into', join(state.into, fillPattern(options.file, io.now())),
    '--heading', fillPattern(options.heading, io.now(), options.label),
  ])
  const opened = await until(() => openDraft(state), timeoutMs)
  if (opened === undefined) throw new Error('The note panel did not open')
  // Two decks can ask at the same moment, and only one panel opens.
  if (opened !== state.draft) throw new Error('Another note is still open')
}

const problems: Record<string, string> = {
  empty: 'Nothing to save yet',
  failed: 'Not saved. The note is still open',
}

/** Resolves only after the panel says that the text is in the file, or kept as a draft. */
export const closeNote = async (how: 'save' | 'cancel', options: NoteOptions, io: Pick<Io, 'dataDir'>, timeoutMs = 3000) => {
  const state = noteState(options, io)
  if ((await openDraft(state)) !== state.draft) throw new Error('This note is not open')
  const said = await ask(how, state, timeoutMs)
  if (said !== 'done') throw new Error(problems[said] ?? 'The note is still open')
}

// ---- Widget

/** Remembers a found helper, so polling does not start a process each time. */
const found = new WeakSet<Io>()
const helperExists = async (io: Io) => {
  if (found.has(io)) return true
  try {
    await io.helper(['version'])
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
  found.add(io)
  return true
}

/** A shortcut goes out only while the panel is really in front. */
const intoPanel = (effect: Effect): Effect => (effect.do === 'hotkey' ? { ...effect, app: HELPER_ID } : effect)

const noticeView = (label: string, notice: NonNullable<KeyView['notice']>, detail?: string): KeyView => ({ label, icon: 'note', notice, detail })

export const note = defineWidget({
  type: 'note',
  summary: 'Quick note into a local Markdown file, typed or dictated.',
  options: noteOptions,
  every: 2000,
  load: async (options, io) => {
    if (!(await helperExists(io))) return { state: 'unconfigured', hint: NO_HELPER }
    const state = noteState(options, io)
    const [current, draft] = await Promise.all([openDraft(state), orMissing(stat(state.draft))])
    return { state: 'ready', value: { open: current === state.draft, draft: draft !== undefined && draft.size > 0 }, at: io.now() }
  },
  view: (reading, { options }) => {
    const label = options.label ?? 'Note'
    if (!('value' in reading)) return noticeView(label, reading.state, noticeDetail(reading))
    const { open: isOpen, draft } = reading.value
    return {
      label,
      icon: 'note',
      value: isOpen ? 'Open' : 'New',
      ...(isOpen ? { live: true, tone: 'accent' } : draft ? { detail: 'Draft kept' } : {}),
      ...(reading.state === 'stale' ? { notice: 'stale', detail: clockTime(reading.at) } : {}),
    }
  },
  page: (reading, { options }) => {
    if (reading.state === 'unconfigured') return [{ view: noticeView('Note', 'unconfigured', reading.hint) }]
    const isOpen = 'value' in reading && reading.value.open
    if (!isOpen) return [{ view: { label: 'Note', value: 'Open', icon: 'note' }, tap: { do: 'run', action: 'open' } }]
    const dictate: PageKey = options.dictation
      ? { view: { label: 'Dictate', icon: 'dictate', tone: 'accent' }, tap: intoPanel(options.dictation) }
      : { view: { label: 'Dictate', icon: 'dictate', notice: 'unconfigured', detail: 'Set dictation' } }
    return [
      dictate,
      { view: { label: 'Save', icon: 'save', tone: 'good' }, tap: { do: 'run', action: 'save', next: 'back' } },
      { view: { label: 'Cancel', icon: 'stop', detail: 'Keeps draft' }, tap: { do: 'run', action: 'cancel', next: 'back' } },
    ]
  },
  gestures: { tap: { do: 'run', action: 'open', next: 'page' } },
  actions: {
    open: ({ options, io }) => openNote(options, io),
    save: ({ options, io }) => closeNote('save', options, io),
    cancel: ({ options, io }) => closeNote('cancel', options, io),
  },
})
