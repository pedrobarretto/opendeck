import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

export const clockId = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)
export const logPath = (dir: string, clock: string) => join(dir, 'clocks', clockId.parse(clock) + '.jsonl')
const event = z.strictObject({ action: z.enum(['start', 'stop']), at: z.int().min(0).max(8640000000000000) })
export type Session = { start: number; end: number | null }

export async function readSessions(dataDir: string, clock: string) {
  const data = await readFile(logPath(dataDir, clock), 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return ''
    throw error
  })
  const sessions: Session[] = []
  // A newline commits an event. A killed writer may leave an uncommitted suffix.
  for (const line of data.split('\n').slice(0, -1)) {
    const { action, at } = event.parse(JSON.parse(line))
    const last = sessions.at(-1)
    if (action === 'start' && last?.end !== null) sessions.push({ start: at, end: null })
    if (action === 'stop' && last?.end === null) last.end = Math.max(last.start, at)
  }
  return sessions
}

export function boundaries(now: number, weekStart: number) {
  const date = new Date(now)
  // From the calendar date each time: where clocks change at midnight, days start at 01:00.
  const dayStart = (day: number) => new Date(date.getFullYear(), date.getMonth(), day).getTime()
  const day = date.getDate()
  return { today: dayStart(day), week: dayStart(day - ((date.getDay() - weekStart + 7) % 7)), month: dayStart(1) }
}

// Epoch milliseconds throughout. Count the union even if the clock moved backwards.
export function totals(sessions: readonly Session[], now: number, weekStart = 1) {
  const { today, week, month } = boundaries(now, weekStart)
  const result = { today: 0, week: 0, month: 0 }
  let through = Math.min(month, week)
  for (const session of [...sessions].sort((a, b) => a.start - b.start)) {
    const start = Math.max(through, session.start)
    const end = Math.min(now, session.end ?? now)
    if (end <= start) continue
    result.today += Math.max(0, end - Math.max(today, start))
    result.week += Math.max(0, end - Math.max(week, start))
    result.month += Math.max(0, end - Math.max(month, start))
    through = end
  }
  return result
}

export function elapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(seconds / 60)
  const pad = (n: number) => String(n).padStart(2, '0')
  return (minutes >= 60 ? Math.floor(minutes / 60) + ':' + pad(minutes % 60) : minutes) + ':' + pad(seconds % 60)
}

/** Totals do not need seconds: "3:07" is three hours and seven minutes. */
export const hoursMinutes = (ms: number) => {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
}

const cell = (text: string) => '"' + (/^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"'

// Only completed sessions have a final duration. Each row belongs to one local day.
export function toCsv(sessions: readonly Session[]) {
  const rows = ['start,end,duration_seconds,day']
  for (const { start, end } of sessions) {
    if (end === null) continue
    for (let cursor = start; cursor < end;) {
      const date = new Date(cursor)
      const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()]
        .map((n) => String(n).padStart(2, '0'))
        .join('-')
      const until = Math.min(end, new Date(cursor).setHours(24, 0, 0, 0))
      rows.push(
        [date.toISOString(), new Date(until).toISOString(), String((until - cursor) / 1000), day].map(cell).join(','),
      )
      cursor = until
    }
  }
  return rows.join('\r\n') + '\r\n'
}
