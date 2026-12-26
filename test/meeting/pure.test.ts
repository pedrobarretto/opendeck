import assert from 'node:assert/strict'
import { test } from 'node:test'
import { meetingLink, safeLink } from '../../src/widgets/meeting/links.ts'
import { countdown, rank, when } from '../../src/widgets/meeting/time.ts'
import { event, minute, now } from './fixture.ts'

const first = (events: ReturnType<typeof event>[]) => rank(events, now, 5 * minute)[0]?.id

test('countdown', () => {
  const at = (from: number) => countdown(event(from, from + 30), now)
  assert.equal(at(12), '12m')
  assert.equal(at(0.2), '1m')
  assert.equal(at(0), 'now')
  assert.equal(at(-10), 'now')
  assert.equal(at(59.5), 'in 1h')
  assert.equal(at(150), 'in 2h')
  assert.equal(at(3 * 24 * 60), 'in 3d')
  assert.equal(countdown(event(-60, 600, { allDay: true }), now), 'today')
})

test('time text names the day when it is not today', () => {
  assert.equal(when(event(30, 60), now), '12:30-13:00')
  assert.equal(when(event(24 * 60, 25 * 60), now), 'Tue 12:00')
})

test('the running meeting shows until the next one is close', () => {
  const running = event(-30, 30)
  assert.equal(first([event(20, 50), running]), running.id)
  assert.equal(first([running, event(4, 40)]), 'event 4')
  assert.equal(first([event(-60, 0), event(90, 120), event(40, 50)]), 'event 40')
  assert.equal(first([event(-50, 30), running]), running.id)
  assert.equal(first([event(-60, -1)]), undefined)
})

test('all-day events never hide a timed one', () => {
  const day = event(-720, 720, { allDay: true, id: 'day' })
  assert.equal(first([day, event(300, 330)]), 'event 300')
  assert.equal(first([day]), 'day')
  const tomorrow = event(720, 2160, { allDay: true, id: 'tomorrow' })
  assert.deepEqual(rank([tomorrow, day], now, 0).map(({ id }) => id), ['day', 'tomorrow'])
  assert.deepEqual([countdown(day, now), countdown(tomorrow, now)], ['today', 'Tue'])
})

test('known services are recognised', () => {
  const provider = (url: string) => safeLink(url)?.provider
  assert.equal(provider('https://meet.google.com/abc-defg-hij'), 'Meet')
  assert.equal(provider('https://example.zoom.us/j/123?pwd=x'), 'Zoom')
  assert.equal(provider('https://teams.microsoft.com/l/meetup-join/19%3ameeting'), 'Teams')
  assert.equal(provider('https://teams.microsoft.com/meet/123?p=x'), 'Teams')
  assert.equal(provider('https://teams.live.com/meet/123'), 'Teams')
  assert.equal(provider('https://example.webex.com/meet/room'), 'Webex')
  assert.equal(provider('zoommtg://zoom.us/join?confno=123'), 'Zoom')
  assert.equal(provider('msteams:/l/meetup-join/19%3ameeting'), 'Teams')
  assert.deepEqual(safeLink('https://www.example.com/room'), { url: 'https://www.example.com/room', provider: undefined, host: 'example.com' })
})

test('hostile links are refused or shown under their real host', () => {
  for (const url of [
    'http://meet.google.com/abc-defg-hij',
    'https://meet.google.com@example.com/abc-defg-hij',
    'javascript:alert(1)',
    'file:///Applications/Example.app',
    'shortcuts://run-shortcut?name=x',
    'x-apple.systempreferences:com.example',
    'zoommtg://zoom.us.example.com/join?confno=1',
    'zoommtg://example.com/join',
    'zoommtg://zoom.us/settings',
    'zoommtg://zoom.us/join?action=join',
    'msteams:/l/app/example',
    'msteams://example.com/l/meetup-join/x',
    '-a Example',
    '',
  ]) assert.equal(safeLink(url), undefined, url)
  for (const url of ['https://zoom.us.example.com/j/1', 'https://example.com/https://zoom.us/j/1', 'https://notzoom.us/j/1']) {
    const link = safeLink(url)
    assert.equal(link?.provider, undefined, url)
    assert.match(link?.host ?? '', /example\.com|notzoom\.us/)
  }
  for (const url of ['https://meet.google.com/about', 'https://www.webex.com/pricing', 'https://zoom.us/pricing']) assert.equal(safeLink(url)?.provider, undefined, url)
})

test('a known service beats other links, and stray links in notes are ignored', () => {
  const agenda = { from: 'url' as const, url: 'https://example.com/agenda' }
  const zoom = { from: 'notes' as const, url: 'https://example.zoom.us/j/123' }
  assert.equal(meetingLink([agenda, zoom])?.provider, 'Zoom')
  assert.equal(meetingLink([agenda])?.host, 'example.com')
  assert.equal(meetingLink([{ from: 'notes', url: 'https://example.com/unsubscribe' }]), undefined)
})
