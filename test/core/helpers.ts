import type { Io } from '../../src/core/contracts.ts'
import type { Timers } from '../../src/core/gestures.ts'

/** Time that moves only when a test says so. */
export const fakeClock = (start = Date.parse('2030-01-15T10:00:00Z')) => {
  let now = start
  const pending = new Set<{ at: number; run: () => void }>()
  const timers: Timers = {
    set: (run, ms) => {
      const timer = { at: now + ms, run }
      pending.add(timer)
      return () => pending.delete(timer)
    },
  }
  return {
    timers,
    now: () => now,
    advance: (ms: number) => {
      const end = now + ms
      for (;;) {
        const [next] = [...pending].filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at)
        if (!next) break
        now = next.at
        pending.delete(next)
        next.run()
      }
      now = end
    },
  }
}

const refuse = (name: string) => async () => {
  throw new Error(`${name} must not be used in this test`)
}

export const fakeIo = (overrides: Partial<Io> = {}): Io => ({
  now: Date.now,
  exec: refuse('exec'),
  fetch: refuse('fetch'),
  secret: refuse('secret'),
  helper: refuse('helper'),
  dataDir: '/nonexistent/opendeck-test',
  ...overrides,
})

/** Lets promise callbacks run. */
export const flush = () => new Promise((resolve) => setImmediate(resolve))
