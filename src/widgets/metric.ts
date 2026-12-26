import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { defineWidget, failure, iconNames, type Io, type Reading } from '../core/contracts.ts'
import { createLine } from '../core/line.ts'
import { clockTime, noticeDetail } from './notice.ts'

/** The file always keeps this many, because keys that show less can share it. */
const MAX_POINTS = 200

const options = z.strictObject({
  url: z.url().refine((raw) => {
    if (!URL.canParse(raw)) return false
    const url = new URL(raw)
    return (
      url &&
      !url.username &&
      !url.password &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' && /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(url.hostname)))
    )
  }, 'Use HTTPS or loopback HTTP without credentials'),
  path: z.string().regex(/^[^.]+(?:\.[^.]+)*$/),
  headers: z
    .record(
      z.string().regex(/^[\w-]+$/),
      z.strictObject({
        secret: z.string().min(1),
        prefix: z
          .string()
          .regex(/^[^\r\n]*$/)
          .default(''),
      }),
    )
    .default({}),
  label: z.string().default('Metric'),
  unit: z.string().default(''),
  decimals: z.int().min(0).max(6).default(0),
  compact: z.boolean().default(true),
  everySeconds: z.int().min(15).max(86400).default(60),
  history: z.int().min(2).max(MAX_POINTS).default(48),
  icon: z.enum(iconNames).default('chart'),
  warnBelow: z.number().optional(),
  warnAbove: z.number().optional(),
})
type Options = z.output<typeof options>
const points = z.array(z.object({ at: z.int(), value: z.number().nullable() }))
type Points = z.output<typeof points>
type Value = { number: number; history: Points }

async function parseBody(response: Response): Promise<unknown> {
  if (!response.body) throw failure('Missing JSON')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const chunk = await reader.read().catch(() => {
      throw failure('Metric read failed')
    })
    if (chunk.done) break
    size += chunk.value.length
    if (size > 1024 * 1024) {
      await reader.cancel().catch(() => {})
      throw failure('Metric exceeds 1 MiB')
    }
    chunks.push(chunk.value)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    throw failure('Invalid JSON')
  }
}

async function sample(o: Options, io: Io, headers: Headers) {
  let response: Response
  try {
    response = await io.fetch(o.url, { headers, redirect: 'error' })
  } catch {
    throw failure('Metric request failed')
  }
  if (response.redirected || (response.status >= 300 && response.status < 400)) throw failure('Redirect blocked')
  if (!response.ok) throw failure('Metric HTTP ' + response.status)
  let data = await parseBody(response)
  for (const key of o.path.split('.')) {
    if (!data || typeof data !== 'object' || !Object.hasOwn(data, key)) throw failure('Metric path missing')
    data = Reflect.get(data, key)
  }
  if (typeof data !== 'number' || !Number.isFinite(data)) throw failure('Metric is not a number')
  return data
}

/** Keys can share a file, so each change reads what the one before wrote. */
const inLine = createLine()

const record = (o: Options, io: Io, value: number | null, at: number) => inLine(async () => {
  const dir = join(io.dataDir, 'metrics')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const key = createHash('sha256')
    .update(JSON.stringify([o.url, o.path, o.headers, o.everySeconds]))
    .digest('hex')
  const path = join(dir, key + '.json')
  const raw = await readFile(path, 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return '[]'
    throw error
  })
  let history: Points
  try {
    history = points.parse(JSON.parse(raw))
  } catch {
    // A damaged history must not stop the number itself. The old file stays for whoever wants to look.
    await rename(path, path + '.damaged')
    history = []
  }
  const interval = o.everySeconds * 1000
  const previous = history.at(-1)
  // Another key with the same source, or a manual refresh, has just recorded this interval.
  if (previous && Math.abs(at - previous.at) < interval / 2) {
    previous.value = value ?? previous.value
  } else {
    const gaps = !previous ? 0 : Math.min(MAX_POINTS - 1, Math.round((at - previous.at) / interval) - 1)
    for (let i = gaps; i > 0; i--) history.push({ at: at - i * interval, value: null })
    history.push({ at, value })
  }
  const temp = path + '.' + randomUUID()
  await writeFile(temp, JSON.stringify(history.slice(-MAX_POINTS)), { mode: 0o600, flag: 'wx' })
  await rename(temp, path)
  return history.slice(-o.history)
})

async function load(o: Options, io: Io): Promise<Reading<Value>> {
  const headers = new Headers()
  for (const [name, ref] of Object.entries(o.headers)) {
    const secret = await io.secret(ref.secret).catch(() => {
      throw failure('Metric secret unavailable')
    })
    if (!secret) return { state: 'unconfigured', hint: 'opendeck secret set ' + ref.secret }
    try {
      headers.set(name, ref.prefix + secret)
    } catch {
      throw failure('Invalid metric header')
    }
  }
  const number = await sample(o, io, headers).catch(async (error) => {
    await record(o, io, null, io.now())
    throw error
  })
  const at = io.now()
  return { state: 'ready', at, value: { number, history: await record(o, io, number, at) } }
}

// 1,284 still fits a key; shortening it to "1.3K" would only lose detail.
const format = (n: number, o: Options) =>
  o.compact && Math.abs(n) >= 10_000
    ? new Intl.NumberFormat('en', { notation: 'compact', maximumSignificantDigits: 3 }).format(n)
    : new Intl.NumberFormat('en', { minimumFractionDigits: o.decimals, maximumFractionDigits: o.decimals }).format(n)

export const metric = defineWidget({
  type: 'metric',
  summary: 'A JSON number with a local history and optional warning thresholds.',
  options,
  every: (o) => o.everySeconds * 1000,
  load,
  gestures: { tap: { do: 'page' } },
  view: (reading, { options: o }) => {
    const base = { label: o.label, icon: o.icon }
    if (!('value' in reading)) return { ...base, notice: reading.state, detail: noticeDetail(reading) }
    const { number, history } = reading.value
    const warn = number < (o.warnBelow ?? -Infinity) || number > (o.warnAbove ?? Infinity)
    const spark = history.map((p) => p.value)
    if (reading.state === 'stale') spark.push(null)
    return {
      ...base,
      value: format(number, o),
      detail: reading.state === 'stale' ? clockTime(reading.at) : o.unit,
      spark: spark.slice(-o.history),
      notice: reading.state === 'stale' ? 'stale' : undefined,
      tone: warn ? 'warn' : 'neutral',
      badge: warn ? '!' : undefined,
    }
  },
  page: (reading, { options: o }) => {
    if (!('value' in reading)) return [{ view: { label: o.label, notice: reading.state } }]
    const values = reading.value.history.flatMap((p) => (p.value === null ? [] : [p.value]))
    const notice: 'stale' | undefined = reading.state === 'stale' ? 'stale' : undefined
    const stats = {
      Min: Math.min(...values),
      Max: Math.max(...values),
      Avg: values.reduce((sum, n) => sum + n / values.length, 0),
    }
    return [
      ...Object.entries(stats).map(([label, n]) => ({ view: { label, notice, value: format(n, o), detail: o.unit } })),
      { view: { label: 'Last', notice, value: clockTime(reading.at) } },
    ]
  },
})
