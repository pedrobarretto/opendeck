import type { z } from 'zod'

/**
 * What a widget knows about its data. Every state is distinct on purpose:
 * a missing permission, an old value, and an empty result are never merged,
 * and an absent field is never turned into zero.
 */
export type Reading<T> =
  | { state: 'loading' }
  | { state: 'ready'; value: T; at: number }
  | { state: 'stale'; value: T; at: number; reason: string }
  | { state: 'empty'; at: number }
  | { state: 'denied'; hint: string }
  | { state: 'unconfigured'; hint: string }
  | { state: 'error'; message: string }

export const tones = ['neutral', 'accent', 'good', 'warn', 'bad', 'muted'] as const
export type Tone = (typeof tones)[number]

/** Why a key is not showing fresh data. Always drawn as a shape and text, never colour alone. */
export const notices = ['loading', 'stale', 'empty', 'denied', 'unconfigured', 'error'] as const
export type Notice = (typeof notices)[number]

export const iconNames = [
  'agents', 'quota', 'note', 'players', 'clock', 'timer', 'play', 'stop', 'pause', 'calendar',
  'join', 'mic', 'camera', 'record', 'back', 'more', 'chart', 'alert', 'lock', 'gear', 'check',
  'dictate', 'save', 'export', 'star', 'list', 'app',
] as const
export type IconName = (typeof iconNames)[number]

/** The only thing a widget draws with. The renderer owns layout, type and colour. */
export type KeyView = {
  /** Short name above the value. */
  label?: string
  /** The one thing to read from half a metre away. Aim for six characters or fewer. */
  value?: string
  /** One supporting line below the value. */
  detail?: string
  icon?: IconName
  tone?: Tone
  /** Bar fill from 0 to 1. Leave out when unknown. */
  progress?: number
  /** Small history line, oldest first. `null` marks a gap in the data. */
  spark?: (number | null)[]
  /** Small count or word in the corner. */
  badge?: string
  /** Data condition. May sit on top of a value (`stale`) or replace it. */
  notice?: Notice
  /** Something is running right now (a timer, an agent). */
  live?: boolean
}

/** What a gesture does. Serializable, so the config file and widgets share one vocabulary. */
export type Effect =
  | { do: 'none' }
  /** Open a URL, an app or a file with macOS `open`. */
  | { do: 'open'; target: string }
  /**
   * Send a keyboard shortcut such as `option+m`. With `app` (a bundle id) the app
   * is brought forward first, and nothing is sent unless it really is in front.
   */
  | { do: 'hotkey'; keys: string; app?: string }
  /** Show this widget's detail page on the OpenDeck keys. `keep` turns off the idle return. */
  | { do: 'page'; keep?: boolean }
  /** Show other slots on the OpenDeck keys, each with its own gestures. For more slots than keys. */
  | { do: 'slots'; slots: string[] }
  | { do: 'back' }
  | { do: 'refresh' }
  /** Run one of this widget's own actions, then optionally open or leave its page. */
  | { do: 'run'; action: string; input?: string; next?: 'page' | 'back' }

export type Gesture = 'tap' | 'hold' | 'double'
export type Gestures = Partial<Record<Gesture, Effect>>

/** Side effects reach widgets only through here, so tests can replace all of them. */
export type Io = {
  now: () => number
  /** Runs a program without a shell and resolves to stdout. Rejects on failure or timeout. */
  exec: (file: string, args: string[], options?: { timeoutMs?: number; input?: string }) => Promise<string>
  fetch: (url: string, init?: RequestInit) => Promise<Response>
  /** Reads a secret from the macOS Keychain. `undefined` when it is not there. */
  secret: (name: string) => Promise<string | undefined>
  /**
   * Runs the bundled native helper app and resolves to its stdout. It is a
   * separate app so macOS asks for calendar access in its own name. Rejects with
   * code `ENOENT` when this build has no helper.
   */
  helper: (args: string[], options?: { timeoutMs?: number }) => Promise<string>
  /** Private directory for state, outside any checkout. */
  dataDir: string
}

export type PageKey = { view: KeyView } & Gestures

export type WidgetScope<O> = { options: O; now: number }

/**
 * A widget is data loading plus pure functions. The runtime owns polling,
 * sharing a load between keys, and turning a failed load into `stale` when an
 * earlier value exists. `load` just returns or throws; throw `failure(...)` to
 * ask for a longer wait before the next try.
 */
export type Widget<S extends z.ZodType, T> = {
  type: string
  summary: string
  options: S
  /** Milliseconds between loads. */
  every: number | ((options: z.output<S>) => number)
  load: (options: z.output<S>, io: Io) => Promise<Reading<T>>
  view: (reading: Reading<T>, scope: WidgetScope<z.output<S>>) => KeyView
  /** Detail keys. The runtime adds Back and paging. */
  page?: (reading: Reading<T>, scope: WidgetScope<z.output<S>>) => PageKey[]
  /** Defaults that the slot config may override. */
  gestures?: Gestures
  actions?: Record<string, (scope: { options: z.output<S>; io: Io; reading: Reading<T>; input?: string }) => Promise<void>>
}

export const defineWidget = <S extends z.ZodType, T>(widget: Widget<S, T>) => widget

/** An error that can tell the runtime when to try again (for example after HTTP 429). */
export const failure = (message: string, options: { retryAfterMs?: number } = {}) => Object.assign(new Error(message), options)
