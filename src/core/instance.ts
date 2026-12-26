import { z } from 'zod'
import { describeIssues } from './config.ts'
import type { Gestures, Io, KeyView, PageKey, Reading, Widget } from './contracts.ts'

const LOAD_TIMEOUT_MS = 30_000
const MAX_BACKOFF_MS = 10 * 60_000

/** A widget with its options applied and its types hidden, so unlike widgets can live in one list. */
export type Instance = {
  key: string
  /** Milliseconds until the next load is due. */
  dueIn: (now: number) => number
  refresh: () => Promise<void>
  condition: () => Reading<unknown>['state']
  view: (now: number) => KeyView
  page: ((now: number) => PageKey[]) | undefined
  gestures: Gestures
  run: (action: string, input?: string) => Promise<void>
}

export type WidgetEntry = {
  type: string
  summary: string
  actions: string[]
  hasPage: boolean
  gestures: Gestures
  jsonSchema: () => unknown
  create: (rawOptions: unknown, io: Io) => { ok: true; instance: Instance } | { ok: false; problems: string[] }
}

const stableJson = (value: unknown): string =>
  JSON.stringify(value, (_, inner: unknown) =>
    inner && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1)))
      : inner,
  )

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const retryAfterOf = (error: unknown) =>
  error instanceof Error && 'retryAfterMs' in error && typeof error.retryAfterMs === 'number' ? error.retryAfterMs : undefined

const withTimeout = async <T>(work: Promise<T>, ms: number) => {
  let timer: NodeJS.Timeout | undefined
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out')), ms)
  })
  return Promise.race([work, expired]).finally(() => clearTimeout(timer))
}

export const entry = <S extends z.ZodType, T>(widget: Widget<S, T>): WidgetEntry => ({
  type: widget.type,
  summary: widget.summary,
  actions: Object.keys(widget.actions ?? {}),
  hasPage: widget.page !== undefined,
  gestures: widget.gestures ?? {},
  jsonSchema: () => z.toJSONSchema(widget.options, { io: 'input', unrepresentable: 'any' }),
  create: (rawOptions, io) => {
    const parsed = widget.options.safeParse(rawOptions)
    if (!parsed.success) return { ok: false, problems: describeIssues(parsed.error, 'options') }
    const options = parsed.data
    const every = typeof widget.every === 'function' ? widget.every(options) : widget.every

    let reading: Reading<T> = { state: 'loading' }
    let dueAt = 0
    let failures = 0
    let running: Promise<void> | undefined
    let acting = false
    /** Goes up when an action fails. A load that began before then may show the state from before the action. */
    let epoch = 0

    const load = async () => {
      const began = epoch
      try {
        const loaded = await withTimeout(widget.load(options, io), LOAD_TIMEOUT_MS)
        if (began !== epoch) return
        reading = loaded
        failures = 0
        dueAt = io.now() + every
      } catch (error) {
        if (began !== epoch) return
        const reason = messageOf(error)
        reading =
          reading.state === 'ready' || reading.state === 'stale'
            ? { state: 'stale', value: reading.value, at: reading.at, reason }
            : { state: 'error', message: reason }
        failures += 1
        dueAt = io.now() + (retryAfterOf(error) ?? Math.max(every, Math.min(every * 2 ** failures, MAX_BACKOFF_MS)))
      }
    }

    const refresh = () => {
      running ??= load().finally(() => {
        running = undefined
      })
      return running
    }

    const { view, page, actions } = widget
    return {
      ok: true,
      instance: {
        key: `${widget.type} ${stableJson(options)}`,
        dueIn: (now) => (running ? Infinity : dueAt - now),
        refresh,
        condition: () => reading.state,
        view: (now) => view(reading, { options, now }),
        page: page && ((now) => page(reading, { options, now })),
        gestures: widget.gestures ?? {},
        run: async (name, input) => {
          const action = actions && Object.hasOwn(actions, name) ? actions[name] : undefined
          if (!action) throw new Error(`${widget.type} has no action "${name}"`)
          // A second press while the first is still working must not start a second timer.
          if (acting) return
          acting = true
          try {
            await action({ options, io, reading, ...(input === undefined ? {} : { input }) }).catch((error: unknown) => {
              // It may have worked although the reply was lost. Until the next load the old state is a guess.
              if (reading.state === 'ready') reading = { ...reading, state: 'stale', reason: 'Action failed' }
              dueAt = 0
              epoch += 1
              throw error
            })
            // A load that began before the action would bring back the old state.
            await running
            await refresh()
          } finally {
            acting = false
          }
        },
      },
    }
  },
})
