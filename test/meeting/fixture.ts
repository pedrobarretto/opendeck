import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import type { Io } from '../../src/core/contracts.ts'
import type { CalendarEvent } from '../../src/widgets/meeting/source.ts'

export const minute = 60_000
/** Local noon, so clock texts are the same in every time zone. */
export const now = new Date(2026, 0, 5, 12, 0).getTime()

export const event = (from: number, to: number, change: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: `event ${from}`,
  title: 'Design review',
  calendar: 'Work',
  start: now + from * minute,
  end: now + to * minute,
  allDay: false,
  declined: false,
  location: '',
  url: '',
  links: [],
  ...change,
})

export const fakeIo = async (t: TestContext, helper: Io['helper']): Promise<Io> => {
  const dataDir = await mkdtemp(join(tmpdir(), 'opendeck-test-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  return { dataDir, helper, now: () => now, exec: async () => assert.fail(), fetch: async () => assert.fail(), secret: async () => assert.fail() }
}

export const missing = () => Object.assign(new Error('Helper app is not built'), { code: 'ENOENT' })
