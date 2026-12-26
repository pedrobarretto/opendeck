import type { Reading } from '../core/contracts.ts'

/** Local "14:02". On a stale key it says how old the value is. */
export const clockTime = (at: number) => {
  const date = new Date(at)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** The short reason to print under a notice, when the reading carries one. */
export const noticeDetail = (reading: Reading<unknown>) => {
  if (reading.state === 'denied' || reading.state === 'unconfigured') return reading.hint
  if (reading.state === 'error') return reading.message
  return undefined
}
