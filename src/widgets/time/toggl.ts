import { createHash } from 'node:crypto'
import { z } from 'zod'
import {
  defineWidget,
  failure,
  type Io,
  type KeyView,
  type PageKey,
  type Reading,
  type WidgetScope,
} from '../../core/contracts.ts'
import { createLine } from '../../core/line.ts'
import { clockTime, noticeDetail } from '../notice.ts'
import { elapsed, hoursMinutes, totals } from './sessions.ts'

const id = z.int().positive()
const favorite = z.strictObject({
  label: z.string().min(1),
  description: z.string().optional(),
  projectId: id.optional(),
  tags: z.array(z.string()).optional(),
  billable: z.boolean().optional(),
})
const options = z.strictObject({
  secret: z.string().min(1).default('toggl'),
  workspaceId: id.optional(),
  projectId: id.optional(),
  favorites: z.array(favorite).default([]),
  totals: z.array(z.enum(['today', 'week'])).default(['today', 'week']),
  everySeconds: z.int().min(300).max(86400).default(600),
})
type Options = z.output<typeof options>
const entry = z.object({
  id,
  workspace_id: id,
  project_id: id.nullish(),
  description: z.string().nullish(),
  start: z.iso.datetime({ offset: true }).transform(Date.parse),
  stop: z.iso.datetime({ offset: true }).transform(Date.parse).nullish(),
  duration: z.number(),
  tags: z.array(z.string()).nullish(),
  billable: z.boolean().optional(),
})
type Entry = z.output<typeof entry>
type Value = { current?: Entry; last?: Entry; history: Entry[]; today: number; week: number }
/** Toggl counts personal requests (`me/`) and workspace requests separately, so one can be used up alone. */
type Quota = 'me' | 'workspaces'
type Cache = { entries: Entry[]; at: number; retryAt: Record<Quota, number>; workspace?: number; inLine: ReturnType<typeof createLine> }
const caches = new WeakMap<Io, Map<string, Cache>>()
const hour = 3600000
/** A poll that comes slightly early must not see its own last answer as fresh. */
const SLACK_MS = 10_000
const denied = 'Check Toggl access'
const isRunning = (e: Entry) => e.duration < 0

function client(io: Io, token: string) {
  const accounts = caches.get(io) ?? new Map<string, Cache>()
  caches.set(io, accounts)
  const key = createHash('sha256').update(token).digest('hex')
  const cache: Cache = accounts.get(key) ?? { entries: [], at: -Infinity, retryAt: { me: 0, workspaces: 0 }, inLine: createLine() }
  accounts.set(key, cache)
  const request = async (path: string, method = 'GET', body?: object): Promise<unknown> => {
    const quota: Quota = path.startsWith('me') ? 'me' : 'workspaces'
    const remaining = cache.retryAt[quota] - io.now()
    if (remaining > 0) throw failure('Toggl quota', { retryAfterMs: remaining })
    let response: Response
    try {
      response = await io.fetch('https://api.track.toggl.com/api/v9/' + path, {
        method,
        redirect: 'error',
        headers: {
          Authorization: 'Basic ' + Buffer.from(token + ':api_token').toString('base64'),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      })
    } catch {
      throw failure('Toggl unavailable')
    }
    const { status } = response
    if (status === 401 || status === 403) throw failure(denied)
    if (status === 402 || status === 429) {
      const retry = response.headers.get('Retry-After') ?? response.headers.get('X-Toggl-Quota-Resets-In') ?? ''
      const delay = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - io.now()
      const retryAfterMs = Number.isFinite(delay) && delay > 0 ? delay : hour
      cache.retryAt[quota] = io.now() + retryAfterMs
      throw failure('Toggl quota', { retryAfterMs })
    }
    if (!response.ok) throw failure('Toggl HTTP ' + status)
    if (status === 204) return null
    return response.json().catch(() => {
      throw failure('Invalid Toggl response')
    })
  }
  const fetchEntries = async () => {
    // One list holds the running entry and the history. Looking back beyond Monday
    // includes sessions that span the week boundary.
    const query = new URLSearchParams({
      start_date: new Date(io.now() - 14 * 24 * hour).toISOString(),
      end_date: new Date(io.now() + 24 * hour).toISOString(),
    })
    const result = entry.array().safeParse(await request('me/time_entries?' + query))
    if (!result.success) throw failure('Invalid time entries')
    cache.entries = result.data.sort((a, b) => b.start - a.start)
    cache.at = io.now()
  }
  /** Every slot of one account shares this list, because Toggl allows only 30 of these requests an hour. */
  async function entries(maxAgeMs: number) {
    if (io.now() - cache.at >= maxAgeMs) await fetchEntries()
    return cache.entries
  }
  /** Applies the reply to the shared list, so an action needs no second request to show its result. */
  async function write(path: string, method: 'PATCH' | 'POST', body?: object) {
    // Until a reply arrives nobody knows whether Toggl did it.
    cache.at = -Infinity
    const reply = entry.safeParse(await request(path, method, body))
    if (!reply.success) return
    const changed = reply.data
    const others = cache.entries.filter((e) => e.id !== changed.id)
    cache.entries = [changed, ...others.map((e) =>
      // Toggl allows one running entry, so a new one ends the one before.
      isRunning(e) ? { ...e, stop: changed.start, duration: (changed.start - e.start) / 1000 } : e)].sort((a, b) => b.start - a.start)
    cache.at = io.now()
  }
  async function workspace() {
    if (!cache.workspace) {
      const me = z.object({ default_workspace_id: id }).safeParse(await request('me'))
      if (!me.success) throw failure('Set workspaceId')
      cache.workspace = me.data.default_workspace_id
    }
    return cache.workspace
  }
  return { entries, workspace, write, cache }
}

const matches = (o: Options, e: Entry) =>
  (!o.workspaceId || e.workspace_id === o.workspaceId) && (!o.projectId || e.project_id === o.projectId)

function sums(history: Entry[], current: Entry | undefined, now: number) {
  const sessions = history.map((e) => ({ start: e.start, end: e.stop ?? e.start + e.duration * 1000 }))
  if (current) sessions.push({ start: current.start, end: now })
  const { today, week } = totals(sessions, now)
  return { today, week }
}

async function load(o: Options, io: Io): Promise<Reading<Value>> {
  const token = await io.secret(o.secret).catch(() => {
    throw failure('Toggl secret unavailable')
  })
  if (!token) return { state: 'unconfigured', hint: 'opendeck secret set ' + o.secret }
  const api = client(io, token)
  try {
    // In line with actions, so an answer from before a stop cannot arrive after it and bring the timer back.
    const { entries, at } = await api.cache.inLine(async () => ({ entries: await api.entries(o.everySeconds * 1000 - SLACK_MS), at: api.cache.at }))
    const mine = entries.filter((e) => matches(o, e))
    const current = mine.find(isRunning)
    const history = mine.filter((e) => !isRunning(e))
    return { state: 'ready', at, value: { current, history, last: history[0], ...sums(history, current, io.now()) } }
  } catch (error) {
    if (error instanceof Error && error.message === denied) return { state: 'denied', hint: denied }
    throw error
  }
}

type Action = { options: Options; io: Io; input?: string }
const act =
  (action: 'toggle' | 'resume' | 'start' | 'stop') =>
  async ({ options: o, io, input }: Action) => {
    const token = await io.secret(o.secret).catch(() => {
      throw failure('Toggl secret unavailable')
    })
    if (!token) throw failure('opendeck secret set ' + o.secret)
    const api = client(io, token)
    return api.cache.inLine(async () => {
      // Another client may have changed the timer since the last poll.
      const entries = await api.entries(0).catch((error: unknown) => {
        // Stopping a known entry is safe even when the current state cannot be read.
        if (action === 'start' || action === 'resume' || !api.cache.entries.some((e) => isRunning(e) && matches(o, e))) throw error
        return api.cache.entries
      })
      const running = entries.find(isRunning)
      if (action === 'stop' || action === 'toggle') {
        if (running && matches(o, running)) {
          await api.write(`workspaces/${running.workspace_id}/time_entries/${running.id}/stop`, 'PATCH')
          return
        }
        if (action === 'stop') return
      }
      const item = action === 'start' && input && /^\d+$/.test(input) ? o.favorites[Number(input)] : undefined
      if (action === 'start' && !item) throw failure('Unknown favorite')
      const last = item ? undefined : entries.find((e) => !isRunning(e) && matches(o, e))
      if (!item && !last) throw failure('No recent entry')
      const workspace_id = o.workspaceId ?? last?.workspace_id ?? (await api.workspace())
      const project_id = item?.projectId ?? last?.project_id ?? o.projectId ?? null
      const description = item?.description ?? item?.label ?? last?.description ?? ''
      const tags = item?.tags ?? last?.tags ?? []
      const billable = item?.billable ?? last?.billable
      if (
        running &&
        running.workspace_id === workspace_id &&
        (running.project_id ?? null) === project_id &&
        (running.description ?? '') === description &&
        (billable === undefined || running.billable === billable) &&
        JSON.stringify([...(running.tags ?? [])].sort()) === JSON.stringify([...tags].sort())
      )
        return
      await api.write(`workspaces/${workspace_id}/time_entries`, 'POST', {
        workspace_id,
        project_id,
        description,
        tags,
        billable,
        created_with: 'OpenDeck',
        duration: -1,
        start: new Date(io.now()).toISOString(),
      })
    })
  }

function view(reading: Reading<Value>, { now }: WidgetScope<Options>): KeyView {
  if (!('value' in reading)) return { label: 'Toggl', icon: 'clock', notice: reading.state, detail: noticeDetail(reading) }
  const { current, history } = reading.value
  const today = hoursMinutes(sums(history, current, now).today)
  const old = reading.state === 'stale' ? clockTime(reading.at) : undefined
  const base: KeyView = { icon: 'clock', notice: old === undefined ? undefined : 'stale' }
  return current
    ? { ...base, label: current.description || 'Toggl', value: elapsed(now - current.start), detail: old ?? `today ${today}`, live: true, tone: 'good' }
    : { ...base, label: 'Toggl', value: today, detail: old ?? 'today, stopped' }
}

export const toggl = defineWidget({
  type: 'toggl',
  summary: 'Toggl Track timer, favorites and local day and week totals.',
  options,
  every: (o) => o.everySeconds * 1000,
  load,
  view,
  gestures: { tap: { do: 'page' }, hold: { do: 'run', action: 'toggle' } },
  actions: { start: act('start'), resume: act('resume'), stop: act('stop'), toggle: act('toggle') },
  page: (reading, scope) => {
    const keys: PageKey[] = [{ view: view(reading, scope) }]
    if (!('value' in reading)) return keys
    const { current, history, last } = reading.value
    const values = sums(history, current, scope.now)
    for (const label of scope.options.totals) {
      keys.push({
        view: {
          label: label === 'today' ? 'Today' : 'Week',
          value: hoursMinutes(values[label]),
          detail: 'hours',
          notice: reading.state === 'stale' ? 'stale' : undefined,
        },
      })
    }
    scope.options.favorites.forEach(({ label }, i) =>
      keys.push({
        view: { icon: 'star', label },
        tap: { do: 'run', action: 'start', input: String(i) },
      }),
    )
    keys.push(
      {
        view: { label: 'Resume', detail: last?.description ?? '', icon: 'play' },
        tap: { do: 'run', action: 'resume' },
      },
      { view: { label: 'Stop', icon: 'stop' }, tap: { do: 'run', action: 'stop' } },
    )
    return keys
  },
})
