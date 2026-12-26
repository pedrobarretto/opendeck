import { z } from 'zod'
import type { Io } from '../../core/contracts.ts'
import { parseHotkey } from '../../core/hotkey.ts'

const eventSchema = z.object({
  id: z.string(),
  title: z.string(),
  calendar: z.string(),
  start: z.number(),
  end: z.number(),
  allDay: z.boolean(),
  declined: z.boolean(),
  location: z.string(),
  url: z.string(),
  links: z.array(z.object({ from: z.enum(['url', 'location', 'notes']), url: z.string() })),
})
export type CalendarEvent = z.output<typeof eventSchema>

const failedSchema = z.object({ error: z.string() })
const calendarSchema = z.union([
  z.object({ access: z.literal('granted'), events: z.array(eventSchema) }),
  z.object({ access: z.enum(['denied', 'notDetermined']) }),
])
const devicesSchema = z.object({ microphone: z.boolean().nullable(), camera: z.boolean().nullable() })
export type Devices = z.output<typeof devicesSchema>

/** Never quotes the reply: it can hold event titles, and errors are logged. */
const parse = <S extends z.ZodType>(schema: S, text: string) => {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error('Bad helper reply')
  }
  const reply = schema.safeParse(json)
  if (!reply.success) throw new Error('Bad helper reply')
  return reply.data
}

export const readCalendar = async (io: Io, hours: number) =>
  parse(calendarSchema, await io.helper(['calendar', '--hours', String(hours)], { timeoutMs: 15_000 }))

/** Shows the macOS prompt. Only the "Allow" key calls this. */
export const askForCalendar = async (io: Io) => {
  await io.helper(['calendar', '--request'], { timeoutMs: 120_000 })
}

export const readDevices = async (io: Io): Promise<Devices> => {
  try {
    return parse(devicesSchema, await io.helper(['devices'], { timeoutMs: 5000 }))
  } catch {
    return { microphone: null, camera: null }
  }
}

/** Documented macOS shortcuts. They toggle, and no app offers a way to read the result. */
const shortcuts = {
  mic: { meet: 'command+d', zoom: 'command+shift+a', teams: 'command+shift+m', webex: 'command+shift+m' },
  camera: { meet: 'command+e', zoom: 'command+shift+v', teams: 'command+shift+o', webex: 'control+shift+v' },
}
export type ToggleKind = keyof typeof shortcuts
export const isToggleKind = (value: string | undefined): value is ToggleKind => value === 'mic' || value === 'camera'

const encode = (keys: string) => {
  const hotkey = parseHotkey(keys)
  if (!hotkey) throw new Error('Unknown shortcut')
  return `${hotkey.code}:${hotkey.flags}`
}

export const pressArgs = (kind: ToggleKind) => {
  const { meet, zoom, teams, webex } = shortcuts[kind]
  return [
    'press', '--meet', encode(meet),
    '--call', `us.zoom.xos=${encode(zoom)}`,
    '--call', `com.microsoft.teams2=${encode(teams)}`,
    '--call', `Cisco-Systems.Spark=${encode(webex)}`,
  ]
}

const reasons: Record<string, string> = {
  'accessibility-denied': 'Allow the deck app in System Settings > Privacy & Security > Accessibility',
  'not-a-meeting': 'The front window is not a meeting, so nothing was sent',
  'cannot-confirm': 'This macOS version cannot confirm the call, so nothing was sent',
}

export const toggle = async (io: Io, kind: ToggleKind) => {
  const reply = parse(z.union([z.object({ sent: z.literal(true) }), failedSchema]), await io.helper(pressArgs(kind), { timeoutMs: 8000 }))
  if ('error' in reply) throw new Error(reasons[reply.error] ?? 'Nothing was sent')
}
