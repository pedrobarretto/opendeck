import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { PageKey, Reading } from '../../src/core/contracts.ts'
import { entry } from '../../src/core/instance.ts'
import { meeting } from '../../src/widgets/meeting/index.ts'
import type { CalendarEvent } from '../../src/widgets/meeting/source.ts'
import { event, fakeIo, minute, missing, now } from './fixture.ts'

const options = meeting.options.parse({})
type Devices = { microphone: boolean | null; camera: boolean | null }

const io = (t: TestContext, calendar: unknown, devices: Devices | string = { microphone: true, camera: false }) =>
  fakeIo(t, async ([command]) => {
    if (command === 'calendar') return JSON.stringify(calendar)
    if (command === 'devices') return JSON.stringify(devices)
    return assert.fail(`unexpected ${command}`)
  })
const load = async (t: TestContext, events: CalendarEvent[], raw: unknown = {}, devices?: Devices) => {
  const parsed = meeting.options.parse(raw)
  const reading = await meeting.load(parsed, await io(t, { access: 'granted', events }, devices))
  return { reading, view: meeting.view(reading, { options: parsed, now }), page: meeting.page?.(reading, { options: parsed, now }) ?? [] }
}
const key = (page: PageKey[], label: string) => page.find(({ view }) => view.label === label)

test('next meeting: title, countdown, time and tone', async (t) => {
  const later = await load(t, [event(12, 42)])
  assert.deepEqual(later.view, { label: 'Design review', icon: 'calendar', value: '12m', detail: '12:12-12:42', tone: 'neutral' })
  assert.equal((await load(t, [event(4, 42)])).view.tone, 'warn')
  const running = await load(t, [event(-10, 20), event(10, 40)])
  assert.equal(running.view.value, 'now')
  assert.equal(running.view.live, true)
  assert.equal(running.view.badge, '+1')
})

test('all-day, declined and calendar filters', async (t) => {
  const events = [event(0, 60, { allDay: true }), event(10, 20, { declined: true }), event(20, 30, { calendar: 'Home' })]
  assert.equal((await load(t, events)).view.value, '20m')
  assert.equal((await load(t, events, { declined: true })).view.value, '10m')
  assert.equal((await load(t, events, { excludeCalendars: ['Home'] })).reading.state, 'empty')
  assert.equal((await load(t, events, { includeCalendars: ['Work'], allDay: true })).view.value, 'today')
})

test('no access, not asked, no meetings and no helper are four different things', async (t) => {
  const denied = await meeting.load(options, await io(t, { access: 'denied' }))
  assert.equal(denied.state, 'denied')
  assert.match(denied.state === 'denied' ? denied.hint : '', /System Settings/)
  assert.deepEqual(key(meeting.page?.(denied, { options, now }) ?? [], 'Calendars')?.tap?.do, 'open')

  const notAsked = await meeting.load(options, await io(t, { access: 'notDetermined' }))
  assert.equal(notAsked.state, 'unconfigured')
  assert.deepEqual(key(meeting.page?.(notAsked, { options, now }) ?? [], 'Calendars')?.tap, { do: 'run', action: 'ask' })

  const { reading } = await load(t, [])
  assert.equal(reading.state, 'empty')

  const none = await meeting.load(options, await fakeIo(t, async () => { throw missing() }))
  assert.deepEqual(none, { state: 'unconfigured', hint: 'No helper app' })
  assert.equal(key(meeting.page?.(none, { options, now }) ?? [], 'Calendars'), undefined)
})

test('only the Allow key can trigger the permission prompt', async (t) => {
  const calls: string[][] = []
  const recording = await fakeIo(t, async (args) => {
    calls.push(args)
    return '{"access":"notDetermined"}'
  })
  const reading = await meeting.load(options, recording)
  assert.ok(calls.every((args) => !args.includes('--request')))
  await meeting.actions?.ask?.({ options, io: recording, reading })
  assert.deepEqual(calls.at(-1), ['calendar', '--request'])
})

test('a timeout keeps the old meeting, marked stale, and never repeats private text', async (t) => {
  let fail: string | undefined
  let clock = now
  const shared = await fakeIo(t, async ([command]) => {
    if (fail === 'timeout') throw new Error('open timed out')
    if (fail) return fail
    return command === 'devices' ? '{"microphone":null,"camera":null}' : JSON.stringify({ access: 'granted', events: [event(30, 60)] })
  })
  const created = entry(meeting).create({}, { ...shared, now: () => clock })
  assert.ok(created.ok)
  await created.instance.refresh()
  fail = 'timeout'
  clock = now + 10 * minute
  await created.instance.refresh()
  assert.equal(created.instance.condition(), 'stale')
  const view = created.instance.view(clock)
  assert.deepEqual([view.value, view.notice, view.detail], ['20m', 'stale', '12:00'])
  // The meeting ended while the data was old.
  assert.equal(created.instance.view(now + 90 * minute).value, undefined)

  fail = '{"access":"granted","events":[{"title":"Design review"}]}'
  const fresh = entry(meeting).create({}, shared)
  assert.ok(fresh.ok)
  await fresh.instance.refresh()
  assert.equal(fresh.instance.view(now).notice, 'error')
  assert.doesNotMatch(JSON.stringify(fresh.instance.view(now)), /Design/)
})

test('mic and camera say Toggle, and device use is worded as use', async (t) => {
  const { page } = await load(t, [event(-5, 25)])
  assert.deepEqual([key(page, 'Mic')?.view.value, key(page, 'Mic')?.view.detail], ['Toggle', 'Mic in use'])
  assert.equal(key(page, 'Camera')?.view.detail, 'Camera not used')
  const unknown = await load(t, [event(-5, 25)], {}, { microphone: null, camera: null })
  assert.equal(key(unknown.page, 'Mic')?.view.detail, undefined)
  assert.doesNotMatch(JSON.stringify([page, unknown.page]), /\b(on|off|muted|unmuted)\b/i)
})

test('toggle sends the documented keys through the guard, and a refusal is an error', async (t) => {
  const calls: string[][] = []
  let answer = '{"sent":true}'
  const recording = await fakeIo(t, async (args) => {
    calls.push(args)
    return answer
  })
  const reading: Reading<never> = { state: 'loading' }
  const run = (input: string) => meeting.actions?.toggle?.({ options, io: recording, reading, input })
  await run('mic')
  // command = 1048576, shift = 131072, d = 2, a = 0, m = 46
  assert.deepEqual(calls[0], [
    'press', '--meet', '2:1048576', '--call', 'us.zoom.xos=0:1179648',
    '--call', 'com.microsoft.teams2=46:1179648', '--call', 'Cisco-Systems.Spark=46:1179648',
  ])
  answer = '{"error":"not-a-meeting"}'
  await assert.rejects(async () => run('camera'), /nothing was sent/)
  await assert.rejects(async () => run('speaker'), /mic or camera/)
  assert.equal(calls.length, 2)
})

test('page: join, overlapping join, notetaker and time left', async (t) => {
  const links = [{ from: 'location' as const, url: 'https://meet.google.com/abc-defg-hij' }]
  const { page } = await load(t, [event(-10, 20, { links }), event(10, 40, { title: 'Planning' }), event(200, 230, { title: 'Later' })])
  assert.deepEqual(key(page, 'Join')?.tap, { do: 'open', target: 'https://meet.google.com/abc-defg-hij' })
  assert.equal(key(page, 'Join')?.view.detail, 'Meet')
  assert.equal(key(page, 'Planning')?.tap, undefined)
  assert.equal(key(page, 'Later'), undefined)
  assert.deepEqual(key(page, 'Notetaker')?.tap, { do: 'hotkey', keys: 'option+m' })
  assert.doesNotMatch(JSON.stringify(key(page, 'Notetaker')), /stop/i)
  assert.equal(key(page, 'Left')?.view.value, '20m')
  assert.equal(key(page, 'Left')?.view.detail, 'ends 12:20')
})

test('notetaker and join targets can be set, but not to an unsafe link', async (t) => {
  const effect = { do: 'open', target: 'https://example.com/notes' }
  const { page } = await load(t, [event(5, 20)], { notetaker: { effect }, join: [{ title: 'design', target: 'https://example.com/room' }] })
  assert.deepEqual(key(page, 'Notetaker')?.tap, effect)
  assert.deepEqual(key(page, 'Join')?.tap, { do: 'open', target: 'https://example.com/room' })
  assert.equal(key((await load(t, [], { notetaker: null })).page, 'Notetaker'), undefined)
  assert.equal(meeting.options.safeParse({ join: [{ title: 'x', target: 'file:///x' }] }).success, false)
})

test('an old reading says nothing about the microphone', async (t) => {
  const { reading } = await load(t, [event(5, 20)])
  assert.equal(reading.state, 'ready')
  const keys = (page: PageKey[] | undefined) => key(page ?? [], 'Mic')?.view.detail
  assert.equal(keys(meeting.page?.(reading, { options, now })), 'Mic in use')
  assert.equal(keys(meeting.page?.({ ...reading, state: 'stale', reason: 'x' }, { options, now })), undefined)
})
