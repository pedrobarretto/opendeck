import { mkdir, open, readdir, rename, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { z } from 'zod'
import { defineWidget, type Io, type KeyView, type PageKey, type Reading } from '../../core/contracts.ts'
import { isAlive } from '../../core/process.ts'
import { clockTime, noticeDetail } from '../notice.ts'
import { boundaries, clockId, elapsed, hoursMinutes, logPath, readSessions, totals, toCsv, type Session } from './sessions.ts'

const options = z.strictObject({
  clock: clockId.default('default'),
  label: z.string().min(1).default('Timer'),
  rate: z.strictObject({ amount: z.number().nonnegative(), currency: z.string().regex(/^[A-Z]{3}$/) }).optional(),
  maxHours: z.number().positive().default(12),
  weekStart: z.int().min(0).max(6).default(1),
})
type Options = z.output<typeof options>
type Scope = { io: Io; options: Options }

const hasCode = (error: unknown, code: string) => error instanceof Error && 'code' in error && error.code === code

/** Far longer than one append takes. */
const LOCK_MS = 30_000

// Rename publishes a non-empty directory atomically. Only the unique owner
// file we observed may be removed, even when two processes recover a dead owner.
async function acquire(path: string) {
  const owner = process.pid + '-' + randomUUID()
  const staging = path + '.' + owner
  await mkdir(staging, { mode: 0o700 })
  await writeFile(join(staging, owner), '', { mode: 0o600 })
  try {
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        await rename(staging, path)
        return () => unlink(join(path, owner))
      } catch (error) {
        if (!hasCode(error, 'EEXIST') && !hasCode(error, 'ENOTEMPTY')) throw error
      }
      const [holder] = await readdir(path)
      if (!holder) continue
      // The age matters too, because another program can get the process id of a dead owner.
      const { mtimeMs } = await stat(join(path, holder)).catch(() => ({ mtimeMs: Date.now() }))
      if (!isAlive(Number(holder.split('-')[0])) || Date.now() - mtimeMs > LOCK_MS) {
        await unlink(join(path, holder)).catch((error) => {
          if (!hasCode(error, 'ENOENT')) throw error
        })
        continue
      }
      await wait(20)
    }
    throw new Error('Clock busy')
  } catch (error) {
    await unlink(join(staging, owner))
    await rmdir(staging)
    throw error
  }
}

const change =
  (action: 'start' | 'stop' | 'toggle') =>
  async ({ io, options: { clock } }: Scope) => {
    const path = logPath(io.dataDir, clock)
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    const lock = path + '.lock'
    const release = await acquire(lock)
    try {
      const running = (await readSessions(io.dataDir, clock)).at(-1)?.end === null
      const next = running ? 'stop' : 'start'
      if (action !== 'toggle' && action !== next) return
      const file = await open(path, 'a+', 0o600)
      try {
        const bytes = await file.readFile()
        const committed = bytes.lastIndexOf(10) + 1
        if (committed < bytes.length) await file.truncate(committed)
        await file.appendFile(JSON.stringify({ action: next, at: io.now() }) + '\n')
        await file.sync()
      } finally {
        await file.close()
      }
    } finally {
      await release()
    }
  }

async function exportCsv({ io, options: { clock } }: Scope) {
  const dir = join(io.dataDir, 'exports')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const csv = toCsv(await readSessions(io.dataDir, clock))
  await writeFile(join(dir, clock + '-' + randomUUID() + '.csv'), csv, { flag: 'wx', mode: 0o600 })
}

function keys(reading: Reading<Session[]>, { options, now }: { options: Options; now: number }): PageKey[] {
  if (!('value' in reading)) return [{ view: { label: options.label, notice: reading.state } }]
  const sessions = reading.value
  const live = sessions.at(-1)?.end === null
  // Only sessions that still count in a visible total are worth a warning.
  const { week, month } = boundaries(now, options.weekStart)
  const check = sessions.some(({ start, end }) => (end ?? now) > Math.min(week, month) && (end ?? now) - start > options.maxHours * 3600000)
  const base: KeyView = {
    notice: reading.state === 'stale' ? 'stale' : undefined,
    badge: check ? 'Check' : undefined,
    tone: check ? 'warn' : live ? 'good' : 'neutral',
    detail: 'hours',
  }
  const sums = totals(sessions, now, options.weekStart)
  const result: PageKey[] = [
    { view: { ...base, label: 'Today', value: hoursMinutes(sums.today) } },
    { view: { ...base, label: 'Week', value: hoursMinutes(sums.week) } },
    { view: { ...base, label: 'Month', value: hoursMinutes(sums.month) } },
  ]
  if (options.rate) {
    const { amount, currency } = options.rate
    const money = (ms: number) =>
      new Intl.NumberFormat('en', { style: 'currency', currency, maximumFractionDigits: 0 }).format((amount * ms) / 3600000)
    result.push({ view: { ...base, label: 'Month', value: money(sums.month), detail: `today ${money(sums.today)}` } })
  }
  result.push(
    {
      view: { label: live ? 'Stop' : 'Start', icon: live ? 'stop' : 'play', live },
      tap: { do: 'run', action: live ? 'stop' : 'start' },
    },
    { view: { label: 'Export', icon: 'export' }, tap: { do: 'run', action: 'export' } },
  )
  return result
}

export const stopwatch = defineWidget({
  type: 'stopwatch',
  summary: 'A local clock with daily, weekly and monthly totals and CSV export.',
  options,
  every: 15000,
  load: async ({ clock }, io): Promise<Reading<Session[]>> => ({
    state: 'ready',
    value: await readSessions(io.dataDir, clock),
    at: io.now(),
  }),
  view: (reading, scope) => {
    const { label, weekStart } = scope.options
    if (!('value' in reading)) return { label, icon: 'timer', notice: reading.state, detail: noticeDetail(reading) }
    const last = reading.value.at(-1)
    const today = hoursMinutes(totals(reading.value, scope.now, weekStart).today)
    const base = { ...keys(reading, scope)[0]?.view, label, icon: 'timer' as const }
    const old = reading.state === 'stale' ? clockTime(reading.at) : undefined
    return last?.end === null
      ? { ...base, live: true, value: elapsed(scope.now - last.start), detail: old ?? `today ${today}` }
      : { ...base, value: today, detail: old ?? 'today, stopped' }
  },
  page: keys,
  gestures: { tap: { do: 'run', action: 'toggle' }, hold: { do: 'page' } },
  actions: { start: change('start'), stop: change('stop'), toggle: change('toggle'), export: exportCsv },
})
