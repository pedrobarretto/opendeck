import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseConfig } from '../core/config.ts'
import type { Io } from '../core/contracts.ts'
import { registry } from '../widgets/index.ts'

const MINUTE = 60_000
/** A fixed local moment, so the picture is the same on every run. */
const NOW = new Date(2030, 0, 15, 14, 18).getTime()
const iso = (offsetMinutes: number) => new Date(NOW + offsetMinutes * MINUTE).toISOString()

const usage = (provider: string) => ({
  schema: 'openusage.limits.v2',
  generatedAt: iso(0),
  providers: {
    [`${provider}@example1`]: {
      displayName: 'Example account',
      fetchedAt: iso(-1),
      expiresAt: iso(5),
      stale: false,
      resources: {
        session: { kind: 'consumption', unit: 'percent', limit: 100, used: 32, remaining: 68, resetsAt: iso(130) },
        weekly: { kind: 'consumption', unit: 'percent', limit: 100, used: 21, remaining: 79, resetsAt: iso(4 * 1440) },
      },
    },
  },
})

const agent = (id: number, title: string, status: string, startedMinutesAgo: number | null) => ({
  id: `run-${id}`,
  title,
  provider: 'example',
  model: 'example-model',
  status,
  startedAt: startedMinutesAgo === null ? null : iso(-startedMinutesAgo),
  updatedAt: iso(-1),
})

const calendar = {
  access: 'granted',
  events: [
    {
      id: 'e1', title: 'Design review', calendar: 'Work', start: NOW + 12 * MINUTE, end: NOW + 42 * MINUTE, allDay: false, declined: false,
      location: 'Room 2', url: 'https://meet.google.com/abc-defg-hij', links: [{ from: 'url', url: 'https://meet.google.com/abc-defg-hij' }],
    },
  ],
}
const helper: Record<string, unknown> = { calendar, version: { version: 1 }, devices: { microphone: true, camera: false } }

/** The example config with invented answers from every source. Touches no account, app or private file. */
export const createDemo = async () => {
  const dir = mkdtempSync(join(tmpdir(), 'opendeck-demo-'))
  const database = join(dir, 'agents.sqlite')
  writeFileSync(database, '')
  let now = NOW
  let visitors = 1200

  const io: Io = {
    now: () => now,
    exec: async (file, [first = '']) => {
      if (file.endsWith('sqlite3')) {
        return JSON.stringify([agent(1, 'Fix login form', 'working', 24), agent(2, 'Write release notes', 'working', 7), agent(3, 'Update icons', 'waiting', null)])
      }
      if (file.endsWith('openusage')) return JSON.stringify(usage(first))
      throw new Error('The demo runs no programs')
    },
    fetch: async () => Response.json({ visitors: { now: visitors } }),
    secret: async () => undefined,
    helper: async ([command = '']) => JSON.stringify(helper[command] ?? {}),
    dataDir: join(dir, 'data'),
  }

  const example = readFileSync(new URL('../../examples/config.json', import.meta.url), 'utf8')
  const parsed = parseConfig(example)
  if (!parsed.ok) throw new Error(parsed.problems.join('\n'))
  const { config } = parsed
  const optionsOf = (id: string) => {
    const item = config.slots[id]
    return item?.ok ? item.slot.options : {}
  }
  const create = (type: string, options: unknown) => {
    const created = registry.find((widget) => widget.type === type)?.create(options, io)
    if (!created?.ok) throw new Error(`The demo cannot create ${type}`)
    return created.instance
  }

  // Past readings and sessions come from the real widgets at earlier times.
  const metric = create('metric', optionsOf('visitors'))
  for (const [index, value] of [980, 1010, 1004, 1060, 1090, 1072, 1130, 1175, 1160, 1210, 1244, 1230, 1268].entries()) {
    now = NOW - (13 - index) * 5 * MINUTE
    visitors = value
    await metric.refresh()
  }
  visitors = 1284
  const clock = create('stopwatch', optionsOf('clock'))
  now = NOW - 134 * MINUTE - 8000
  await clock.run('start')
  now = NOW

  const agents = config.slots.agents
  if (agents?.ok) agents.slot.options = { ...agents.slot.options, databases: [database] }
  return { config, io, dispose: () => rmSync(dir, { recursive: true, force: true }) }
}
