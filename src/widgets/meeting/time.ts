import { clockTime } from '../notice.ts'

export type Span = { start: number; end: number; allDay: boolean }

const MINUTE = 60_000

/** "12m", "2h", "3d". Minutes round up, so "1m" stays until the start; hours round down, so nobody comes late. */
export const duration = (ms: number) => {
  const minutes = Math.ceil(ms / MINUTE)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`
}

const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const isToday = (event: Span, now: number) => event.start <= now || new Date(event.start).toDateString() === new Date(now).toDateString()

export const countdown = (event: Span, now: number) => {
  if (event.allDay) return isToday(event, now) ? 'today' : days[new Date(event.start).getDay()] ?? ''
  if (event.start <= now) return 'now'
  const left = duration(event.start - now)
  return left.endsWith('m') ? left : `in ${left}`
}

export const when = (event: Span, now: number) => {
  if (event.allDay) return 'All day'
  const start = new Date(event.start)
  return isToday(event, now) ? `${clockTime(event.start)}-${clockTime(event.end)}` : `${days[start.getDay()]} ${clockTime(event.start)}`
}

/**
 * Meetings in the order they matter now. One that starts soon goes before one in
 * progress, then the latest started, then the next. All-day events come last.
 */
export const rank = <E extends Span>(events: E[], now: number, soonMs: number) => {
  const open = events.filter((event) => event.end > now)
  const timed = open.filter((event) => !event.allDay)
  const later = timed.filter((event) => event.start > now).sort((a, b) => a.start - b.start)
  const running = timed.filter((event) => event.start <= now).sort((a, b) => b.start - a.start)
  const isSoon = (event: E) => event.start - now <= soonMs
  return [...later.filter(isSoon), ...running, ...later.filter((event) => !isSoon(event)), ...open.filter((event) => event.allDay).sort((a, b) => a.start - b.start)]
}

export const overlaps = (a: Span, b: Span) => !a.allDay && !b.allDay && a.start < b.end && b.start < a.end
