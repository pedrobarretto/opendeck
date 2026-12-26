import { z } from 'zod'
import { effectSchema } from '../../core/config.ts'
import { defineWidget, type KeyView, type PageKey, type Reading } from '../../core/contracts.ts'
import { closeNote, isMissing, noteOptions, openNote } from '../note.ts'
import { clockTime, noticeDetail } from '../notice.ts'
import { meetingLink, safeLink } from './links.ts'
import { askForCalendar, isToggleKind, readCalendar, readDevices, toggle, type CalendarEvent, type Devices } from './source.ts'
import { countdown, duration, overlaps, rank, when } from './time.ts'

const NOT_ASKED = 'Allow calendar'
const NO_HELPER = 'No helper app'
const DENIED = 'Allow OpenDeck Helper in System Settings > Privacy & Security > Calendars'
const CALENDAR_SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars'

const options = z.strictObject({
  hoursAhead: z.number().min(1).max(168).default(12),
  soonMinutes: z.number().min(0).max(120).default(5).describe('From this many minutes before the start the key stands out.'),
  includeCalendars: z.array(z.string()).default([]).describe('Calendar names. Empty means all.'),
  excludeCalendars: z.array(z.string()).default([]),
  allDay: z.boolean().default(false).describe('Also show all-day events.'),
  declined: z.boolean().default(false).describe('Also show events you declined.'),
  join: z
    .array(
      z.strictObject({
        title: z.string().min(1).describe('Matches events whose title contains this text.'),
        target: z.string().refine((target) => safeLink(target) !== undefined, 'Use an https link or a Zoom or Teams app link.'),
      }),
    )
    .default([])
    .describe('Join targets for events without a usable link.'),
  notetaker: z
    .strictObject({
      label: z.string().max(20).default('Notetaker'),
      effect: effectSchema.default({ do: 'hotkey', keys: 'option+m' }),
    })
    .nullable()
    .prefault({})
    .describe('Starts or joins with your notetaker. null hides the key.'),
  note: noteOptions.prefault({ label: 'Meeting' }),
})
type Options = z.output<typeof options>
type Value = { events: CalendarEvent[]; devices: Devices }

const wanted = ({ includeCalendars, excludeCalendars, allDay, declined }: Options) => (event: CalendarEvent) =>
  (allDay || !event.allDay) &&
  (declined || !event.declined) &&
  (includeCalendars.length === 0 || includeCalendars.includes(event.calendar)) &&
  !excludeCalendars.includes(event.calendar)

const linkOf = (event: CalendarEvent, { join }: Options) => {
  const chosen = join.find(({ title }) => event.title.toLowerCase().includes(title.toLowerCase()))
  return chosen ? safeLink(chosen.target) : meetingLink(event.links)
}

const valueOf = (reading: Reading<Value>) => ('value' in reading ? reading.value : undefined)

const ranked = (reading: Reading<Value>, { soonMinutes }: Options, now: number) =>
  rank(valueOf(reading)?.events ?? [], now, soonMinutes * 60_000)

const base = { label: 'Meeting', icon: 'calendar' } satisfies KeyView

const joinKey = (event: CalendarEvent, options: Options, first: boolean): PageKey => {
  const link = linkOf(event, options)
  const label = first ? 'Join' : event.title || 'Join'
  if (!link) return { view: { label, icon: 'join', notice: 'empty', detail: 'No link' } }
  return { view: { label, icon: 'join', tone: 'good', detail: link.provider ?? link.host }, tap: { do: 'open', target: link.url } }
}

/** "In use" is about any app on this Mac. It says nothing about being muted, and the wording must not either. */
const toggleKey = (kind: 'mic' | 'camera', inUse: boolean | null): PageKey => {
  const label = kind === 'mic' ? 'Mic' : 'Camera'
  return {
    view: { label, icon: kind, value: 'Toggle', ...(inUse === null ? {} : { detail: inUse ? `${label} in use` : `${label} not used` }) },
    tap: { do: 'run', action: 'toggle', input: kind },
  }
}

const timeKey = (event: CalendarEvent, now: number): PageKey => ({
  view: {
    icon: 'clock',
    ...(event.allDay
      ? { label: when(event, now), detail: countdown(event, now) }
      : event.start > now
        ? { label: 'Starts in', value: duration(event.start - now), detail: when(event, now) }
        : { label: 'Left', value: duration(event.end - now), detail: `ends ${clockTime(event.end)}`, progress: (now - event.start) / (event.end - event.start) }),
  },
})

const accessKeys = (reading: Reading<Value>): PageKey[] => {
  if (reading.state === 'denied') {
    return [{ view: { label: 'Calendars', icon: 'lock', notice: 'denied', detail: 'Open Settings' }, tap: { do: 'open', target: CALENDAR_SETTINGS } }]
  }
  if (reading.state !== 'unconfigured') return []
  return reading.hint === NOT_ASKED
    ? [{ view: { label: 'Calendars', value: 'Allow', icon: 'lock', tone: 'accent', detail: 'macOS will ask' }, tap: { do: 'run', action: 'ask' } }]
    : [{ view: { ...base, notice: 'unconfigured', detail: reading.hint } }]
}

export const meeting = defineWidget({
  type: 'meeting',
  summary: 'Next calendar meeting with a countdown, and keys to join, toggle mic and camera, and take notes.',
  options,
  every: 30_000,
  load: async (options, io): Promise<Reading<Value>> => {
    try {
      const calendar = await readCalendar(io, options.hoursAhead)
      if (calendar.access !== 'granted') {
        return calendar.access === 'denied' ? { state: 'denied', hint: DENIED } : { state: 'unconfigured', hint: NOT_ASKED }
      }
      const events = calendar.events.filter(wanted(options))
      const devices = await readDevices(io)
      if (events.length === 0) return { state: 'empty', at: io.now() }
      return { state: 'ready', value: { events, devices }, at: io.now() }
    } catch (error) {
      if (isMissing(error)) return { state: 'unconfigured', hint: NO_HELPER }
      throw error
    }
  },
  view: (reading, { options, now }) => {
    switch (reading.state) {
      case 'ready':
      case 'stale': {
        const [event, ...others] = ranked(reading, options, now)
        const stale = reading.state === 'stale' ? { notice: 'stale' as const, detail: clockTime(reading.at) } : {}
        if (!event) return { ...base, notice: 'empty', detail: 'No meetings', ...stale }
        const running = !event.allDay && event.start <= now
        const soon = !event.allDay && !running && event.start - now <= options.soonMinutes * 60_000
        const clashes = others.filter((other) => overlaps(event, other)).length
        return {
          label: event.title || 'Meeting',
          icon: 'calendar',
          value: countdown(event, now),
          detail: when(event, now),
          tone: running ? 'good' : soon ? 'warn' : 'neutral',
          ...(running ? { live: true } : {}),
          ...(clashes ? { badge: `+${clashes}` } : {}),
          ...stale,
        }
      }
      case 'empty':
        return { ...base, notice: 'empty', detail: 'No meetings' }
      case 'denied':
        return { ...base, notice: 'denied', detail: 'Tap for help' }
      default:
        return { ...base, notice: reading.state, detail: noticeDetail(reading) }
    }
  },
  page: (reading, { options, now }) => {
    const [event, ...others] = ranked(reading, options, now)
    // An old answer about the microphone is worse than none.
    const devices = reading.state === 'ready' ? reading.value.devices : undefined
    const { notetaker } = options
    return [
      ...accessKeys(reading),
      ...(event ? [joinKey(event, options, true)] : []),
      toggleKey('mic', devices?.microphone ?? null),
      toggleKey('camera', devices?.camera ?? null),
      ...(notetaker
        ? [{ view: { label: notetaker.label, icon: 'record', value: 'Start', detail: 'or join' }, tap: notetaker.effect } satisfies PageKey]
        : []),
      {
        view: { label: 'Note', icon: 'note', detail: 'Hold to save' },
        tap: { do: 'run', action: 'note' },
        hold: { do: 'run', action: 'save-note' },
      },
      ...(event ? [timeKey(event, now)] : []),
      ...(event ? others.filter((other) => overlaps(event, other)).map((other) => joinKey(other, options, false)) : []),
    ]
  },
  gestures: { tap: { do: 'page', keep: true } },
  actions: {
    ask: ({ io }) => askForCalendar(io),
    toggle: async ({ io, input }) => {
      if (!isToggleKind(input)) throw new Error('toggle needs mic or camera')
      await toggle(io, input)
    },
    note: ({ options, io }) => openNote(options.note, io),
    'save-note': ({ options, io }) => closeNote('save', options.note, io),
  },
})
