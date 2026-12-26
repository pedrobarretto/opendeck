import type { Config } from '../core/config.ts'
import type { Effect, Gesture, Io, KeyView } from '../core/contracts.ts'
import type { HostCommand } from '../core/host.ts'
import type { Instance, WidgetEntry } from '../core/instance.ts'
import { createRuntime } from '../core/runtime.ts'

export const COLUMNS = 5
export const ROWS = 3
const DEVICE = 'simulator'
/** Longer than the runtime's guard against presses meant for the previous page. */
const SETTLE_MS = 350

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const contextOf = (index: number) => `key-${index}`

export type SimKey = { slot: string } | { native: string } | null

/** Where each slot sits: the config's `deck`, or the slots in order from the bottom row up. */
export const layoutOf = (config: Config): SimKey[] => {
  const size = COLUMNS * ROWS
  if (config.deck) return Array.from({ length: size }, (_, index) => config.deck?.[index] ?? null)
  const ids = Object.keys(config.slots)
  const start = Math.max(0, Math.floor((size - ids.length) / COLUMNS) * COLUMNS)
  return Array.from({ length: size }, (_, index) => {
    const id = ids[index - start]
    return id === undefined ? null : { slot: id }
  })
}

const withoutActions = (registry: WidgetEntry[], report: (message: string) => void): WidgetEntry[] =>
  registry.map((widget) => ({
    ...widget,
    create: (options, io) => {
      const created = widget.create(options, io)
      if (!created.ok) return created
      const instance: Instance = { ...created.instance, run: async (action, input) => report(`dry run: ${widget.type} ${action}${input === undefined ? '' : ` ${input}`}`) }
      return { ok: true, instance }
    },
  }))

/**
 * The real runtime on a pretend deck, in this process. Nothing leaves the deck:
 * unless `perform` is given, opens, shortcuts and widget actions are only reported.
 */
export const createSimDeck = (options: {
  config: Config
  registry: WidgetEntry[]
  io: Io
  report?: (message: string) => void
  perform?: (effect: Extract<Effect, { do: 'open' | 'hotkey' }>) => Promise<void>
  onChange?: () => void
}) => {
  const report = options.report ?? (() => {})
  const views = new Map<string, KeyView>()
  let layout = layoutOf(options.config)

  const runtime = createRuntime({
    registry: options.perform ? options.registry : withoutActions(options.registry, report),
    io: options.io,
    log: report,
    config: options.config,
    // The view travels as the "image", so a preview can draw the whole deck at once.
    render: (view) => Buffer.from(JSON.stringify(view)),
    send: (command: HostCommand) => {
      if (command.event === 'showAlert') report(`alert on ${command.context}`)
      if (command.event !== 'setImage') return
      const [, data = ''] = command.payload.image.split(',')
      views.set(command.context, JSON.parse(Buffer.from(data, 'base64').toString('utf8')))
      options.onChange?.()
    },
    perform:
      options.perform ??
      (async (effect) => report(effect.do === 'open' ? `dry run: open ${effect.target}` : `dry run: shortcut ${effect.keys}`)),
  })

  const appear = () =>
    layout.forEach((key, index) => {
      if (!key || !('slot' in key)) return
      runtime.handle({
        event: 'willAppear',
        context: contextOf(index),
        device: DEVICE,
        payload: { settings: { slot: key.slot }, coordinates: { column: index % COLUMNS, row: Math.floor(index / COLUMNS) } },
      })
    })
  appear()

  const down = (index: number) => runtime.handle({ event: 'keyDown', context: contextOf(index), device: DEVICE })
  const up = (index: number) => runtime.handle({ event: 'keyUp', context: contextOf(index), device: DEVICE })
  let timing: { holdMs: number; doubleMs: number } = options.config

  return {
    runtime,
    keys: () => layout.map((key, index) => (key && 'slot' in key ? (views.get(contextOf(index)) ?? {}) : key)),
    indexOf: (slot: string) => layout.findIndex((key) => key !== null && 'slot' in key && key.slot === slot),
    /** Loads everything once and draws the result. */
    settle: async () => {
      await Promise.all(runtime.slots().map((slot) => ('instance' in slot ? slot.instance.refresh() : undefined)))
      runtime.repaint()
    },
    press: async (index: number, gesture: Gesture) => {
      down(index)
      if (gesture === 'hold') await sleep(timing.holdMs + 30)
      up(index)
      if (gesture === 'double') {
        down(index)
        up(index)
      }
      await sleep(Math.max(timing.doubleMs, SETTLE_MS) + 30)
    },
    setConfig: (config: Config) => {
      layout.forEach((key, index) => {
        if (key && 'slot' in key) runtime.handle({ event: 'willDisappear', context: contextOf(index), device: DEVICE })
      })
      layout = layoutOf(config)
      timing = config
      views.clear()
      runtime.setConfig(config)
      appear()
      // A layout without any OpenDeck key draws nothing by itself.
      options.onChange?.()
    },
  }
}
