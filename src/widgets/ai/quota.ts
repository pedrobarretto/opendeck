import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { defineWidget, type Io, type KeyView, type Reading } from '../../core/contracts.ts'
import { expandHome } from '../../core/paths.ts'
import { clockTime, noticeDetail } from '../notice.ts'
import { duration } from './time.ts'

const options = z.object({
  helper: z.string().min(1).default('/Applications/OpenUsage.app/Contents/Helpers/openusage'),
  provider: z.enum(['all', 'codex', 'claude']).default('all'),
  account: z.union([z.int().nonnegative(), z.string().min(1)]).default(0),
  window: z.enum(['session', 'weekly', 'tightest']).default('tightest'),
  show: z.enum(['remaining', 'used']).default('remaining'),
})
type Options = z.output<typeof options>
const date = z.iso.datetime({ offset: true }).transform(Date.parse).nullish()
const resource = z.object({
  kind: z.string().optional(), unit: z.string().optional(),
  remaining: z.number().nullish(), used: z.number().nullish(), resetsAt: date,
})
const snapshot = z.object({
  schema: z.literal('openusage.limits.v2'),
  providers: z.record(z.string(), z.object({
    stale: z.boolean().optional(), fetchedAt: date, expiresAt: date,
    resources: z.record(z.string(), resource).default({}),
  })),
})

const providers = [{ id: 'codex', name: 'Codex' }, { id: 'claude', name: 'Claude' }]

function parseAccounts(raw: string, wanted: Options['provider'], now: number) {
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    // The parser's own message quotes the text, which can hold an account name.
    throw new Error('OpenUsage reply is not JSON')
  }
  const result = snapshot.safeParse(json)
  if (!result.success) throw new Error('Unexpected OpenUsage limits schema')
  const data = result.data
  // Accounts are numbered per provider, the way a person would count them.
  return providers.filter(({ id }) => wanted === 'all' || wanted === id).flatMap(({ id, name }) =>
    Object.entries(data.providers)
      .filter(([key]) => key === id || key.startsWith(id + '@'))
      .map(([key, account], index, same) => ({
        key, provider: name, number: same.length > 1 ? index + 1 : undefined, at: account.fetchedAt ?? now,
        // After a reset the old percentage says nothing about the new window.
        stale: [account.expiresAt, ...Object.values(account.resources).map((r) => r.resetsAt)].some((at) => at != null && at <= now) || account.stale,
        windows: Object.entries(account.resources)
          .filter(([, r]) => (!r.kind || r.kind === 'consumption') && (!r.unit || r.unit === 'percent'))
          .map(([name, r]) => ({ name, ...r })),
      })))
}
type Account = ReturnType<typeof parseAccounts>[number]
type Quota = { accounts: Account[]; selected: Account }

function choiceFile(config: Options, io: Io) {
  const id = createHash('sha256').update(JSON.stringify(config)).digest('hex')
  return join(io.dataDir, `quota-${id}.txt`)
}
function missing(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

async function load(config: Options, io: Io): Promise<Reading<Quota>> {
  let raw: string
  try {
    raw = await io.exec(expandHome(config.helper), config.provider === 'all' ? [] : [config.provider])
  } catch (error) {
    if (missing(error)) return { state: 'unconfigured', hint: 'Install OpenUsage or set the helper path.' }
    throw error
  }
  const now = io.now()
  const accounts = parseAccounts(raw, config.provider, now)
  if (!accounts.length) return { state: 'empty', at: now }
  const choice = await readFile(choiceFile(config, io), 'utf8').catch(error => {
    if (!missing(error)) throw error
  })
  const selected = accounts.find(a => a.key === choice) ?? (typeof config.account === 'number'
    ? accounts[config.account] : accounts.find(a => a.key === config.account))
  if (!selected) return { state: 'unconfigured', hint: 'Selected OpenUsage account unavailable.' }
  const value = { accounts, selected }
  return selected.stale
    ? { state: 'stale', value, at: selected.at, reason: 'OpenUsage cache stale or expired' }
    : { state: 'ready', value, at: selected.at }
}

function remainingForSort(w: Account['windows'][number]) {
  return w.remaining ?? (w.used == null ? Infinity : 100 - w.used)
}

function percent(window: Account['windows'][number] | undefined, show: Options['show']): KeyView {
  const n = window?.[show]
  if (n == null) return { value: '?' }
  return { value: Math.round(n) + '%', progress: Math.max(0, Math.min(1, n / 100)) }
}

export const quota = defineWidget({
  type: 'ai-quota', summary: 'Cached OpenUsage limits', every: 60000, options, load,
  gestures: { tap: { do: 'page' }, hold: { do: 'run', action: 'next-account' } },
  actions: {
    async 'next-account'({ options, io, reading }) {
      if (!('value' in reading)) return
      const { accounts, selected } = reading.value
      const next = accounts[(accounts.findIndex(a => a.key === selected.key) + 1) % accounts.length]
      if (!next || accounts.length < 2) return
      await mkdir(io.dataDir, { recursive: true, mode: 0o700 })
      await writeFile(choiceFile(options, io), next.key, { mode: 0o600 })
    },
  },
  view(reading, { options: o, now }) {
    const word = o.show === 'used' ? 'used' : 'left'
    if (!('value' in reading)) {
      return { label: `Limits ${word}`, icon: 'quota', notice: reading.state, detail: noticeDetail(reading) }
    }
    const { selected } = reading.value
    const window = o.window === 'tightest'
      ? selected.windows.toSorted((a, b) => remainingForSort(a) - remainingForSort(b))[0]
      : selected.windows.find(w => w.name === o.window)
    const left = window ? remainingForSort(window) : Infinity
    const reset = window?.resetsAt == null ? undefined : duration(window.resetsAt - now)
    return { label: `${selected.provider} ${word}`, icon: 'quota', ...percent(window, o.show),
      tone: left <= 5 ? 'bad' : left <= 20 ? 'warn' : left === Infinity ? 'neutral' : 'good',
      // A key that is set to one account by its id has no need for a number, and usually a name of its own.
      badge: selected.number === undefined || selected.key === o.account ? undefined : '#' + selected.number,
      detail: reading.state === 'stale' ? clockTime(reading.at)
        : [window?.name ?? (o.window === 'tightest' ? undefined : o.window), reset].filter(Boolean).join(' · ') || 'no limits',
      notice: reading.state === 'stale' ? 'stale' : undefined }
  },
  page(reading, { options, now }) {
    if (!('value' in reading)) return []
    return reading.value.accounts.flatMap(a => (a.windows.length ? a.windows : [undefined]).map(w => ({
      view: {
        label: `${a.provider}${a.number ? ' ' + a.number : ''}`,
        ...percent(w, options.show), badge: options.show === 'used' ? 'used' : 'left',
        detail: `${w?.name ?? 'no limits'} · ${w?.resetsAt == null ? '?' : duration(w.resetsAt - now)}`,
        notice: a.stale || (reading.state === 'stale' && !reading.value.selected.stale) ? 'stale' as const : undefined,
      },
    })))
  },
})
