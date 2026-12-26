import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appendFile, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import type { Io } from '../../src/core/contracts.ts'
import { entry } from '../../src/core/instance.ts'
import { boundaries } from '../../src/widgets/time/sessions.ts'
import { stopwatch, toggl, readSessions, totals, toCsv } from '../../src/widgets/time/index.ts'

process.env.TZ = 'America/New_York'
const hour = 3600000
const now = Date.parse('2026-03-09T01:00:00-04:00')
const io: Io = {
  dataDir: '',
  now: () => now,
  secret: async () => 'fixture',
  helper: async () => assert.fail(),
  exec: async () => assert.fail(),
  fetch: async () => assert.fail(),
}

test('local day and week clamp overlapping spans across DST', () => {
  const start = Date.parse('2026-03-07T23:00:00-05:00')
  const sessions = [
    { start, end: null },
    { start: now - hour, end: now },
  ]
  assert.deepEqual(totals(sessions, now, 0), { today: hour, week: 24 * hour, month: 25 * hour })
  assert.equal(totals(sessions, now, 1).week, hour)
  const csv = toCsv([{ start, end: now }])
  assert.match(csv, /"82800","2026-03-08"\r\n/)
  assert.equal(csv.trim().split('\r\n').length, 4)
  assert.equal(
    totals([{ start: Date.parse('2026-11-01T00:00:00-04:00'), end: null }], Date.parse('2026-11-01T23:30:00-05:00'))
      .today,
    24.5 * hour,
  )
})

test('exclusive starts, restart, stale lock, torn suffix, private exports and no implicit rate', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'clock-'))
  t.after(() => rm(dataDir, { recursive: true }))
  const options = stopwatch.options.parse({ clock: 'a' })
  const scope = { options, io: { ...io, dataDir }, reading: { state: 'loading' } } as const
  const actions = stopwatch.actions
  assert.ok(actions?.start && actions.stop && actions.export)
  await Promise.all([actions.start(scope), actions.start(scope)])
  const path = join(dataDir, 'clocks/a.jsonl')
  assert.equal((await readFile(path, 'utf8')).trim().split('\n').length, 1)
  assert.equal((await stat(path)).mode & 0o777, 0o600)
  assert.equal((await stat(join(dataDir, 'clocks'))).mode & 0o777, 0o700)
  await appendFile(path, '{"action":')
  await writeFile(path + '.lock/99999999-dead', '')
  const reading = await stopwatch.load(options, { ...scope.io })
  const later = { options, now: now + 13 * hour }
  assert.equal(stopwatch.view(reading, later).badge, 'Check')
  assert.equal(stopwatch.view(reading, later).value, '13:00:00')
  assert.equal(stopwatch.page?.(reading, later).length, 5)
  await actions.stop({ ...scope, io: { ...scope.io, now: () => later.now } })
  assert.deepEqual(await readSessions(dataDir, 'a'), [{ start: now, end: later.now }])
  await Promise.all([actions.export(scope), actions.export(scope)])
  assert.equal((await readdir(join(dataDir, 'exports'))).length, 2)
})

const options = toggl.options.parse({ workspaceId: 1, favorites: [{ label: 'Project A' }] })
const active: { workspace_id: number; id: number; start: string; duration: number; description: string; project_id?: number } = {
  workspace_id: 1,
  id: 2,
  start: new Date(now - 2 * hour).toISOString(),
  duration: -1,
  description: 'Project A',
}

/** A Toggl account in memory. It allows one running entry, like the real one. */
const account = (start: (typeof active)[] = []) => {
  const state = { entries: start, calls: [] as string[], fail: undefined as Response | 'lost' | undefined, now }
  const json = (body: unknown) => Response.json(body, { headers: { 'X-Toggl-Quota-Remaining': '9' } })
  const stopAll = () => {
    state.entries = state.entries.map((e) => (e.duration < 0 ? { ...e, stop: new Date(state.now).toISOString(), duration: (state.now - Date.parse(e.start)) / 1000 } : e))
  }
  const fake: Io = {
    ...io,
    now: () => state.now,
    fetch: async (url, init) => {
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Basic ' + Buffer.from('fixture:api_token').toString('base64'))
      const method = init?.method ?? 'GET'
      state.calls.push(method)
      if (state.fail instanceof Response && url.includes('/me/')) return state.fail.clone()
      if (method === 'GET') return json(state.entries)
      stopAll()
      if (method === 'POST') {
        const { workspace_id, description } = JSON.parse(String(init?.body))
        state.entries = [{ workspace_id, description, id: 100 + state.calls.length, start: new Date(state.now).toISOString(), duration: -1 }, ...state.entries]
      } else assert.match(url, /\/stop$/)
      if (state.fail === 'lost') throw new Error('connection reset')
      return json(state.entries[0])
    },
  }
  return { state, fake, count: () => state.calls.splice(0).join(' ') }
}
const togglActions = toggl.actions
assert.ok(togglActions?.start && togglActions.stop && togglActions.resume && togglActions.toggle)
const { start: startToggl, stop: stopToggl, resume: resumeToggl, toggle: toggleToggl } = togglActions

test('Toggl: one request shows everything, and an action needs only one more', async () => {
  const { state, fake, count } = account([active])
  const scope = { options, io: fake, input: '0', reading: { state: 'loading' } } as const
  const reading = await toggl.load(options, fake)
  assert.equal(count(), 'GET')
  assert.equal(reading.state, 'ready')
  assert.equal(reading.value.today, hour)
  assert.equal(toggl.view(reading, { options, now: now + 7000 }).value, '2:00:07')

  await startToggl(scope)
  assert.equal(count(), 'GET', 'the favourite runs already')
  await stopToggl(scope)
  const idle = toggl.view(await toggl.load(options, fake), { options, now })
  assert.deepEqual([idle.live, idle.detail, idle.value], [undefined, 'today, stopped', '1:00'])
  assert.equal(count(), 'GET PATCH')
  await stopToggl(scope)
  assert.equal(count(), 'GET')
  await resumeToggl(scope)
  assert.equal(count(), 'GET POST')
  assert.equal(state.entries.filter((e) => e.duration < 0).length, 1)
  assert.equal(toggl.view(await toggl.load(options, fake), { options, now }).live, true)
  assert.equal(count(), '')
})

test('Toggl: an hour of polling three slots and pressing stays inside 30 personal requests', async () => {
  const { state, fake } = account([active])
  const slots = [{}, { projectId: 5 }, { totals: ['week'] }].map((raw) => entry(toggl).create({ workspaceId: 1, everySeconds: 300, ...raw }, fake))
  for (let second = 0; second < 3600; second += 10) {
    state.now = now + second * 1000
    await Promise.all(slots.map((slot) => (slot.ok && slot.instance.dueIn(state.now) <= 0 ? slot.instance.refresh() : undefined)))
    if (second % 300 === 150 && slots[0]?.ok) await slots[0].instance.run('toggle')
  }
  const personal = state.calls.filter((method) => method === 'GET').length
  assert.ok(personal <= 30, String(personal))
})

test('Toggl: work done elsewhere shows after the next poll', async () => {
  const { state, fake } = account()
  assert.equal(toggl.view(await toggl.load(options, fake), { options, now }).value, '0:00')
  state.entries = [{ ...active, duration: 3600, start: new Date(now - hour).toISOString() }]
  state.now = now + 600_000
  assert.equal(toggl.view(await toggl.load(options, fake), { options, now: state.now }).value, '1:00')
})

test('Toggl: a used-up personal quota still lets a known timer stop, but starts nothing', async () => {
  const { state, fake, count } = account([active])
  await toggl.load(options, fake)
  state.fail = new Response('', { status: 402, headers: { 'X-Toggl-Quota-Resets-In': '600' } })
  const scope = { options, io: fake, input: '0', reading: { state: 'loading' } } as const
  await assert.rejects(startToggl(scope), /quota/)
  count()
  await toggleToggl(scope)
  assert.equal(count(), 'PATCH')
  assert.ok(state.entries.every((e) => e.duration >= 0))
  await assert.rejects(toggleToggl(scope), /quota/)
})

test('Toggl: with an unreadable state, a toggle never ends the timer of another project', async () => {
  const { state, fake, count } = account([{ ...active, id: 3, project_id: 8 }, { ...active, duration: 60, project_id: 9 }])
  const mine = { ...options, projectId: 9 }
  await toggl.load(mine, fake)
  state.fail = new Response('', { status: 402, headers: { 'X-Toggl-Quota-Resets-In': '600' } })
  count()
  await assert.rejects(async () => toggleToggl({ options: mine, io: fake, reading: { state: 'loading' } }), /quota/)
  assert.equal(count(), 'GET')
})

test('Toggl: a slow poll cannot bring a stopped timer back', async () => {
  const { fake } = account([active])
  await toggl.load(options, fake)
  const { fetch } = fake
  let poll: Promise<unknown> | undefined
  fake.fetch = async (url, init) => {
    if (init?.method === 'PATCH') {
      // Another slot asks while the stop is under way, and its answer from before the stop comes last.
      poll = toggl.load(options, fake)
      await wait(20)
      return fetch(url, init)
    }
    const reply = await fetch(url, init)
    if (poll) await wait(60)
    return reply
  }
  await stopToggl({ options, io: fake, reading: { state: 'loading' } })
  await poll
  assert.equal(toggl.view(await toggl.load(options, fake), { options, now }).live, undefined)
})

test('Toggl: a lost reply is never shown as the old state', async () => {
  const { state, fake } = account([{ ...active, duration: 3600 }])
  const slot = entry(toggl).create({ workspaceId: 1 }, fake)
  assert.ok(slot.ok)
  await slot.instance.refresh()
  state.fail = 'lost'
  await assert.rejects(slot.instance.run('toggle'), /unavailable/)
  assert.equal(slot.instance.view(now).notice, 'stale')
  assert.ok(slot.instance.dueIn(now) <= 0)
  await slot.instance.refresh()
  assert.equal(slot.instance.view(now).live, true)
})

test('weeks and months start at the first moment of the day where midnight is skipped', () => {
  const zone = process.env.TZ
  process.env.TZ = 'America/Santiago'
  const { today, week } = boundaries(Date.parse('2026-09-08T12:00:00-03:00'), 1)
  const skipped = boundaries(Date.parse('2026-09-06T12:00:00-03:00'), 1)
  process.env.TZ = zone
  assert.equal(today, Date.parse('2026-09-08T00:00:00-03:00'))
  assert.equal(week, Date.parse('2026-09-07T00:00:00-03:00'))
  assert.equal(skipped.today, Date.parse('2026-09-06T01:00:00-03:00'))
  assert.equal(skipped.week, Date.parse('2026-08-31T00:00:00-04:00'))
})

test('a lock whose process id now belongs to another program does not block the clock', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'clock-'))
  t.after(() => rm(dataDir, { recursive: true }))
  const lock = join(dataDir, 'clocks/a.jsonl.lock')
  await mkdir(lock, { recursive: true })
  await writeFile(join(lock, process.pid + '-crashed'), '')
  const old = new Date(Date.now() - 60_000)
  await utimes(join(lock, process.pid + '-crashed'), old, old)
  await stopwatch.actions?.start?.({ options: stopwatch.options.parse({ clock: 'a' }), io: { ...io, dataDir }, reading: { state: 'loading' } })
  assert.equal((await readSessions(dataDir, 'a')).length, 1)
})

test('Toggl access, sanitized errors and quota delays', async () => {
  assert.equal((await toggl.load(options, { ...io, secret: async () => undefined })).state, 'unconfigured')
  for (const status of [401, 403, 402, 429]) {
    const fake = { ...io, fetch: async () => new Response('fixture', { status, headers: { 'Retry-After': '42' } }) }
    if (status === 401 || status === 403) assert.equal((await toggl.load(options, fake)).state, 'denied')
    else await assert.rejects(toggl.load(options, fake), { retryAfterMs: 42000, message: 'Toggl quota' })
  }
  await assert.rejects(
    toggl.load(options, {
      ...io,
      fetch: async () => {
        throw Error('fixture')
      },
    }),
    { message: 'Toggl unavailable' },
  )
})

test('two independent writers racing to recover a dead lock commit one start', async (t) => {
  const { spawn } = await import('node:child_process')
  const { once } = await import('node:events')
  const dataDir = await mkdtemp(join(tmpdir(), 'clock-'))
  t.after(() => rm(dataDir, { recursive: true }))
  const path = join(dataDir, 'clocks/race.jsonl')
  await mkdir(path + '.lock', { recursive: true })
  await writeFile(path + '.lock/99999999-dead', '')
  const module = new URL('../../src/widgets/time/index.ts', import.meta.url)
  const run = async () => {
    const child = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
      import { stopwatch } from '${module}'
      await stopwatch.actions.start({
        options: stopwatch.options.parse({ clock: 'race' }),
        io: { dataDir: process.argv[1], now: () => 1000 },
      })
    `,
        dataDir,
      ],
      { stdio: 'inherit' },
    )
    const [status] = await once(child, 'exit')
    assert.equal(status, 0)
  }
  await Promise.all([run(), run()])
  assert.equal((await readFile(path, 'utf8')).trim().split('\n').length, 1)
})
