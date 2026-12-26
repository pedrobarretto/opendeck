import type { Gesture } from './contracts.ts'

/** Injected so tests control time. */
export type Timers = { set: (run: () => void, ms: number) => () => void }

export const realTimers: Timers = {
  set: (run, ms) => {
    const id = setTimeout(run, ms)
    return () => clearTimeout(id)
  },
}

type KeyState =
  | { phase: 'down'; cancel: () => void }
  /** A gesture already fired for this press; swallow its release. */
  | { phase: 'spent' }
  | { phase: 'between'; cancel: () => void }

/**
 * Turns keyDown/keyUp into one gesture per press. `hold` fires while the key is
 * still down. `tap` waits for a possible second press only on keys that have a
 * `double`, so ordinary keys stay instant.
 */
export const createGestures = (options: {
  timers?: Timers
  timing: () => { holdMs: number; doubleMs: number }
  has: (key: string, gesture: Gesture) => boolean
  fire: (key: string, gesture: Gesture) => void
}) => {
  const timers = options.timers ?? realTimers
  const keys = new Map<string, KeyState>()

  const cancel = (key: string) => {
    const state = keys.get(key)
    if (state && 'cancel' in state) state.cancel()
    keys.delete(key)
  }

  return {
    down: (key: string) => {
      const state = keys.get(key)
      if (state?.phase === 'between') {
        state.cancel()
        keys.set(key, { phase: 'spent' })
        options.fire(key, 'double')
        return
      }
      // A repeated keyDown without a keyUp must not restart the press.
      if (state) return
      // Without a hold gesture a slow press is still a tap.
      const cancel = options.has(key, 'hold')
        ? timers.set(() => {
            keys.set(key, { phase: 'spent' })
            options.fire(key, 'hold')
          }, options.timing().holdMs)
        : () => {}
      keys.set(key, { phase: 'down', cancel })
    },
    up: (key: string) => {
      const state = keys.get(key)
      if (state?.phase !== 'down') {
        if (state?.phase === 'spent') keys.delete(key)
        return
      }
      state.cancel()
      if (!options.has(key, 'double')) {
        keys.delete(key)
        options.fire(key, 'tap')
        return
      }
      keys.set(key, {
        phase: 'between',
        cancel: timers.set(() => {
          keys.delete(key)
          options.fire(key, 'tap')
        }, options.timing().doubleMs),
      })
    },
    cancel,
    /** After keys were redrawn: a finger still down must not act on the new content. */
    void: (changed: Iterable<string>) => {
      for (const key of changed) {
        const state = keys.get(key)
        if (!state) continue
        if ('cancel' in state) state.cancel()
        if (state.phase === 'between') keys.delete(key)
        else keys.set(key, { phase: 'spent' })
      }
    },
  }
}
