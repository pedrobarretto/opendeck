import { z } from 'zod'
import type { Config, Slot } from './config.ts'
import type { Effect, Gesture, Gestures, Io, KeyView } from './contracts.ts'
import { createGestures, type Timers } from './gestures.ts'
import type { HostCommand, HostMessage } from './host.ts'
import type { Instance, WidgetEntry } from './instance.ts'

/** The host can blank keys without telling plugins, so an unchanged key is still sent this often. */
const RESEND_MS = 60_000
/** Presses this soon after a page change were meant for the previous content. */
const SETTLE_MS = 300
/** The host blanks and re-shows keys on focus changes. Only a longer absence of the key that opened it closes a page. */
const ABSENCE_MS = 3_000

type Key = { context: string; device: string; slot: string | undefined; column: number; row: number }
type OpenPage = { shows: { page: string } | { slots: string[] }; index: number; keep: boolean; touchedAt: number; from: string | undefined }
type Content = { view: KeyView; gestures: Gestures; slot?: string; instance?: Instance }

const problemView = (label: string, detail: string): KeyView => ({ label, detail, notice: 'error', icon: 'alert', tone: 'bad' })

/** Lays detail keys over the available slots: items, then More when they do not fit, then Back. */
export const layoutPage = <T>(items: T[], slots: number, index: number): (T | { more: string } | 'back' | undefined)[] => {
  if (slots === 1) return ['back']
  const fits = items.length <= slots - 1
  const perPage = fits ? slots - 1 : Math.max(1, slots - 2)
  const pages = Math.max(1, Math.ceil(items.length / perPage))
  const start = (index % pages) * perPage
  const shown = Array.from({ length: perPage }, (_, offset) => items[start + offset])
  if (fits) return [...shown, 'back']
  // Two slots cannot hold an item, More and Back. Back wins.
  return slots === 2 ? [shown[0], 'back'] : [...shown, { more: `${(index % pages) + 1}/${pages}` }, 'back']
}

export const createRuntime = (options: {
  registry: WidgetEntry[]
  io: Io
  send: (command: HostCommand) => void
  render: (view: KeyView) => Uint8Array
  /** Effects that leave the deck: `open` and `hotkey`. */
  perform: (effect: Extract<Effect, { do: 'open' | 'hotkey' }>) => Promise<void>
  log: (message: string) => void
  config: Config
  timers?: Timers
}) => {
  const { io, log, registry } = options
  let config = options.config
  const instances = new Map<string, Instance>()
  /** Slot id to its instance, or to the reason it has none. */
  let bound = new Map<string, { slot: Slot; instance: Instance } | { problem: string }>()
  const keys = new Map<string, Key>()
  /** Open pages per device, innermost last. */
  const pages = new Map<string, OpenPage[]>()
  /** When the key that opened a device's pages was last on that device. */
  const lastSeen = new Map<string, number>()
  const changedAt = new Map<string, number>()
  /** What a key did when it was pressed. If that changed before the release, the press is void. */
  const pressed = new Map<string, string>()
  const sent = new Map<string, { view: string; image: string; at: number }>()

  const bind = () => {
    const next: typeof bound = new Map()
    for (const [id, item] of Object.entries(config.slots)) {
      if (!item.ok) {
        next.set(id, { problem: item.problem })
        continue
      }
      const widget = registry.find((candidate) => candidate.type === item.slot.widget)
      if (!widget) {
        next.set(id, { problem: `unknown widget "${item.slot.widget}"` })
        continue
      }
      const created = widget.create(item.slot.options, io)
      if (!created.ok) {
        next.set(id, { problem: created.problems[0] ?? 'invalid options' })
        continue
      }
      // Reusing an equal instance keeps its data across a config reload and shares one load between keys.
      const instance = instances.get(created.instance.key) ?? created.instance
      instances.set(instance.key, instance)
      next.set(id, { slot: item.slot, instance })
    }
    bound = next
    const used = new Set([...bound.values()].flatMap((item) => ('instance' in item ? [item.instance.key] : [])))
    for (const key of instances.keys()) if (!used.has(key)) instances.delete(key)
  }
  bind()

  /** Top left first. The host counts rows from the bottom. */
  const deviceKeys = (device: string) =>
    [...keys.values()].filter((key) => key.device === device).sort((a, b) => b.row - a.row || a.column - b.column)

  const slotContent = (id: string | undefined, now: number): Content => {
    if (id === undefined || id === '') return { view: { label: 'OpenDeck', icon: 'gear', notice: 'unconfigured', detail: 'Pick a slot' }, gestures: {} }
    const item = bound.get(id)
    if (!item) return { view: problemView(id, 'No such slot'), gestures: {} }
    if ('problem' in item) return { view: problemView(id, 'Check config'), gestures: {} }
    const { slot, instance } = item
    return {
      view: { ...instance.view(now), ...(slot.label === undefined ? {} : { label: slot.label }), ...(slot.icon === undefined ? {} : { icon: slot.icon }) },
      gestures: {
        ...instance.gestures,
        ...(slot.tap && { tap: slot.tap }),
        ...(slot.hold && { hold: slot.hold }),
        ...(slot.double && { double: slot.double }),
      },
      slot: id,
      instance,
    }
  }

  const pageItems = ({ shows }: OpenPage, now: number): Content[] => {
    if ('slots' in shows) return shows.slots.map((id) => slotContent(id, now))
    const item = bound.get(shows.page)
    if (!item || !('instance' in item)) return []
    const { instance } = item
    return (instance.page?.(now) ?? []).map(({ view, ...gestures }) => ({ view, gestures, slot: shows.page, instance }))
  }

  /** What a key shows and does right now, from the open page or from its own slot. */
  const contentOf = (key: Key, now: number): Content | { view: KeyView; more: true } => {
    const page = pages.get(key.device)?.at(-1)
    if (!page) return slotContent(key.slot, now)
    const siblings = deviceKeys(key.device)
    const item = layoutPage(pageItems(page, now), siblings.length, page.index)[siblings.indexOf(key)]
    if (item === undefined) return { view: {}, gestures: {} }
    if (item === 'back') return { view: { label: 'Back', icon: 'back' }, gestures: { tap: { do: 'back' } } }
    return 'more' in item ? { view: { label: 'More', icon: 'more', detail: item.more }, more: true } : item
  }

  const draw = () => {
    const now = io.now()
    for (const key of keys.values()) {
      let view: KeyView
      try {
        view = contentOf(key, now).view
      } catch (error) {
        log(`view failed for ${key.slot ?? 'key'}: ${error instanceof Error ? error.message : 'unknown'}`)
        view = problemView(key.slot ?? 'OpenDeck', 'Widget bug')
      }
      const json = JSON.stringify(view)
      const last = sent.get(key.context)
      if (last?.view === json && now - last.at < RESEND_MS) continue
      const image = last?.view === json ? last.image : `data:image/png;base64,${Buffer.from(options.render(view)).toString('base64')}`
      options.send({ event: 'setImage', context: key.context, payload: { image, target: 0 } })
      sent.set(key.context, { view: json, image, at: now })
    }
  }

  const visibleInstances = () => {
    const ids = [...[...keys.values()].map((key) => key.slot ?? ''), ...[...pages.values()].flat().flatMap(({ shows }) => ('slots' in shows ? shows.slots : [shows.page]))]
    return new Set(ids.flatMap((id) => {
      const item = bound.get(id)
      return item && 'instance' in item ? [item.instance] : []
    }))
  }

  const load = () => {
    const now = io.now()
    for (const instance of visibleInstances()) if (instance.dueIn(now) <= 0) void instance.refresh().then(draw)
  }

  /** The keys of a device now mean something else: forget presses that began before. */
  const changed = (device: string) => {
    changedAt.set(device, io.now())
    gestures.void([...keys.values()].filter((key) => key.device === device).map((key) => key.context))
  }

  const topPage = (device: string) => pages.get(device)?.at(-1)

  const closePage = (device: string, only = topPage(device)) => {
    const stack = pages.get(device)
    if (!stack || stack.at(-1) !== only) return
    stack.pop()
    if (stack.length === 0) pages.delete(device)
    changed(device)
  }

  const goHome = (device: string) => {
    if (pages.delete(device)) changed(device)
  }

  const openPage = (device: string, shows: OpenPage['shows'], keep: boolean, from: string | undefined) => {
    if ('page' in shows) {
      const item = bound.get(shows.page)
      if (!item || !('instance' in item) || !item.instance.page) return
    }
    pages.set(device, [...(pages.get(device) ?? []), { shows, index: 0, keep, touchedAt: io.now(), from }])
    lastSeen.set(device, io.now())
    changed(device)
    load()
  }

  const apply = async (device: string, effect: Effect, { slot, instance }: Content) => {
    switch (effect.do) {
      case 'none':
        return
      case 'page':
        if (slot !== undefined) openPage(device, { page: slot }, effect.keep ?? false, slot)
        return
      case 'slots':
        openPage(device, { slots: effect.slots }, false, slot)
        return
      case 'back':
        closePage(device)
        return
      case 'refresh':
        await instance?.refresh()
        return
      case 'run':
        // The page belongs to work in progress here, so it does not time out.
        if (effect.next === 'page' && slot !== undefined) openPage(device, { page: slot }, true, slot)
        {
          const page = topPage(device)
          await instance?.run(effect.action, effect.input)
          // The person may have moved on to another page while the action ran.
          if (effect.next === 'back' && page) closePage(device, page)
        }
        return
      default:
        await options.perform(effect)
    }
  }

  const meaningOf = (content: ReturnType<typeof contentOf>) =>
    'more' in content ? 'more' : JSON.stringify([content.slot, content.instance?.key, content.gestures])

  const fire = (context: string, gesture: Gesture) => {
    const key = keys.get(context)
    if (!key) return
    const now = io.now()
    const page = pages.get(key.device)?.at(-1)
    if (page) page.touchedAt = now
    const content = contentOf(key, now)
    if (pressed.get(context) !== meaningOf(content)) return
    if ('more' in content) {
      if (page) page.index += 1
      changed(key.device)
      draw()
      return
    }
    const effect = content.gestures[gesture]
    if (!effect) return
    apply(key.device, effect, content)
      .catch((error: unknown) => {
        log(`${effect.do} failed: ${error instanceof Error ? error.message : 'unknown'}`)
        options.send({ event: 'showAlert', context })
      })
      .finally(draw)
    draw()
  }

  const gestures = createGestures({
    ...(options.timers && { timers: options.timers }),
    timing: () => config,
    has: (context, gesture) => {
      const key = keys.get(context)
      const content = key && contentOf(key, io.now())
      return content !== undefined && 'gestures' in content && content.gestures[gesture] !== undefined
    },
    fire,
  })

  const forget = (context: string) => {
    gestures.cancel(context)
    keys.delete(context)
    sent.delete(context)
    pressed.delete(context)
  }

  const repaint = () => {
    sent.clear()
    draw()
  }

  return {
    handle: (message: HostMessage) => {
      switch (message.event) {
        case 'willAppear': {
          const { column, row } = message.payload.coordinates ?? { column: 0, row: 0 }
          keys.set(message.context, { context: message.context, device: message.device, slot: message.payload.settings.slot, column, row })
          // One more key shifts the page's items to other keys.
          if (pages.has(message.device)) changed(message.device)
          sent.delete(message.context)
          options.send({ event: 'setTitle', context: message.context, payload: { title: '', target: 0 } })
          load()
          draw()
          return
        }
        case 'willDisappear':
          forget(message.context)
          if (pages.has(message.device)) {
            changed(message.device)
            draw()
          }
          return
        case 'deviceDidDisconnect':
          for (const key of deviceKeys(message.device)) forget(key.context)
          pages.delete(message.device)
          return
        case 'didReceiveSettings': {
          const key = keys.get(message.context)
          if (!key) return
          key.slot = message.payload.settings.slot
          load()
          draw()
          return
        }
        case 'keyDown': {
          const key = keys.get(message.context)
          if (!key || io.now() - (changedAt.get(key.device) ?? 0) < SETTLE_MS) return
          pressed.set(message.context, meaningOf(contentOf(key, io.now())))
          gestures.down(message.context)
          return
        }
        case 'keyUp':
          gestures.up(message.context)
          return
        case 'deviceDidConnect':
        case 'systemDidWakeUp':
          repaint()
          return
        case 'propertyInspectorDidAppear':
        case 'sendToPlugin': {
          // Not every host version echoes setSettings back, so the panel also tells us directly.
          const chosen = z.object({ slot: z.string() }).safeParse('payload' in message ? message.payload : undefined)
          const target = keys.get(message.context)
          if (chosen.success && target) {
            target.slot = chosen.data.slot
            load()
            draw()
          }
          options.send({
            event: 'sendToPropertyInspector',
            action: message.action,
            context: message.context,
            payload: { slots: Object.entries(config.slots).map(([id, item]) => ({ id, widget: item.ok ? item.slot.widget : 'invalid' })) },
          })
          return
        }
      }
    },
    /** Once a second: poll what is due, close idle pages, redraw what changed. */
    tick: () => {
      const now = io.now()
      for (const [device, stack] of pages) {
        // The deck app may have moved on to another of its own pages, which has other keys.
        if (deviceKeys(device).some((key) => key.slot === stack[0]?.from)) lastSeen.set(device, now)
        const idle = stack.every((page) => !page.keep && now - page.touchedAt > config.idleSeconds * 1000)
        const absent = now - (lastSeen.get(device) ?? now) > ABSENCE_MS
        if (idle || absent) goHome(device)
      }
      load()
      draw()
    },
    setConfig: (next: Config) => {
      config = next
      bind()
      const gone = ({ shows }: OpenPage) => ('slots' in shows ? shows.slots : [shows.page]).some((id) => !bound.has(id))
      for (const [device, stack] of pages) if (stack.some(gone)) goHome(device)
      load()
      repaint()
    },
    repaint,
    /** The connection dropped, so nothing we know about visible keys holds any more. */
    forgetKeys: () => {
      for (const context of [...keys.keys()]) forget(context)
    },
    /** Opens a slot's page as a press would, for previews. */
    openPage: (slot: string) => {
      for (const { device, slot: from } of keys.values()) {
        const tap = slotContent(slot, io.now()).gestures.tap
        openPage(device, tap?.do === 'slots' ? { slots: tap.slots } : { page: slot }, true, from)
        break
      }
      draw()
    },
    /** For the CLI: the current content of a slot. */
    slots: () => [...bound].map(([id, item]) => ({ id, ...('instance' in item ? { instance: item.instance } : { problem: item.problem }) })),
  }
}
export type Runtime = ReturnType<typeof createRuntime>
