import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { parseConfig } from '../../src/core/config.ts'
import { defineWidget, failure, type Effect, type KeyView } from '../../src/core/contracts.ts'
import { entry } from '../../src/core/instance.ts'
import { createRuntime, layoutPage } from '../../src/core/runtime.ts'
import { fakeClock, fakeIo, flush } from './helpers.ts'

const setup = (slots: Record<string, unknown>, options: { source?: () => Promise<number>; keys?: string[]; items?: number } = {}) => {
  const clock = fakeClock()
  const calls = { load: 0, action: [] as string[], performed: [] as Effect[], log: [] as string[], alerts: 0, images: 0 }
  const views = new Map<string, KeyView>()
  const number = defineWidget({
    type: 'number',
    summary: 'test',
    options: z.strictObject({ id: z.string().default('x') }),
    every: 10_000,
    load: async (_, io) => {
      calls.load += 1
      return { state: 'ready', value: await (options.source ?? (async () => 7))(), at: io.now() }
    },
    view: (reading) => ('value' in reading ? { value: String(reading.value), ...(reading.state === 'stale' && { notice: 'stale' }) } : { notice: reading.state }),
    page: () => Array.from({ length: options.items ?? 2 }, (_, index) => ({ view: { value: `item ${index}` }, tap: { do: 'run' as const, action: 'poke', input: String(index) } })),
    gestures: { tap: { do: 'page' } },
    actions: {
      poke: async ({ input }) => {
        await flush()
        calls.action.push(input ?? '')
      },
    },
  })
  const broken = defineWidget({
    type: 'broken',
    summary: 'test',
    options: z.strictObject({}),
    every: 1000,
    load: async () => ({ state: 'ready', value: 0, at: 0 }),
    view: () => {
      throw new Error('view bug')
    },
  })
  const configOf = (next: Record<string, unknown>) => {
    const parsed = parseConfig(JSON.stringify({ version: 1, slots: next }))
    assert.ok(parsed.ok)
    return parsed.config
  }
  const runtime = createRuntime({
    registry: [entry(number), entry(broken)],
    io: fakeIo({ now: clock.now }),
    timers: clock.timers,
    config: configOf(slots),
    render: (view) => Buffer.from(JSON.stringify(view)),
    send: (command) => {
      if (command.event === 'showAlert') calls.alerts += 1
      if (command.event !== 'setImage') return
      calls.images += 1
      views.set(command.context, JSON.parse(Buffer.from(command.payload.image.split(',')[1] ?? '', 'base64').toString()))
    },
    perform: async (effect) => void calls.performed.push(effect),
    log: (message) => calls.log.push(message),
  })
  const contexts = options.keys ?? Object.keys(slots)
  const appear = () =>
    contexts.forEach((slot, column) =>
      runtime.handle({ event: 'willAppear', context: `c${column}`, device: 'd', payload: { settings: { slot }, coordinates: { column, row: 0 } } }),
    )
  appear()
  const down = (context: string) => runtime.handle({ event: 'keyDown', context, device: 'd' })
  const up = (context: string) => runtime.handle({ event: 'keyUp', context, device: 'd' })
  const tick = async (seconds = 1) => {
    for (let i = 0; i < seconds; i++) {
      clock.advance(1000)
      runtime.tick()
      await flush()
    }
  }
  const tap = async (context: string) => {
    clock.advance(400)
    down(context)
    up(context)
    await flush()
    await flush()
  }
  return { calls, views, runtime, configOf, contexts, appear, down, up, tick, tap, clock }
}

const number = { widget: 'number' }

test('equal slots share one load, and different options do not', async () => {
  const { calls, views } = setup({ a: number, b: number, c: { widget: 'number', options: { id: 'y' } } })
  await flush()
  assert.equal(calls.load, 2)
  assert.equal(views.get('c0')?.value, '7')
})

test('a failing load keeps the old value marked stale, and never becomes zero', async () => {
  let fail = false
  const { views, tick } = setup({ a: number }, {
    source: async () => {
      if (fail) throw new Error('offline')
      return 7
    },
  })
  await tick()
  fail = true
  await tick(12)
  assert.deepEqual(views.get('c0'), { value: '7', notice: 'stale' })
})

test('a first load that fails is an error, and retryAfterMs is honoured', async () => {
  const { calls, views, tick } = setup({ a: number }, {
    source: async () => {
      throw failure('limit', { retryAfterMs: 60_000 })
    },
  })
  await tick(30)
  assert.equal(views.get('c0')?.notice, 'error')
  assert.equal(calls.load, 1)
  await tick(35)
  assert.equal(calls.load, 2)
})

test('a broken widget, an unknown widget and an unknown slot stay on their own keys', async () => {
  const { views, tick } = setup({ a: { widget: 'broken' }, b: number, c: { widget: 'nope' } }, { keys: ['a', 'b', 'c', 'ghost', ''] })
  await tick()
  assert.equal(views.get('c0')?.detail, 'Widget bug')
  assert.equal(views.get('c1')?.value, '7')
  assert.equal(views.get('c2')?.detail, 'Check config')
  assert.equal(views.get('c3')?.detail, 'No such slot')
  assert.equal(views.get('c4')?.notice, 'unconfigured')
})

test('a page redraws only OpenDeck keys, acts on its items and goes back', async () => {
  const { calls, views, tap } = setup({ a: number, b: number, c: number })
  await flush()
  await tap('c0')
  assert.deepEqual([views.get('c0')?.value, views.get('c1')?.value, views.get('c2')?.label], ['item 0', 'item 1', 'Back'])
  await tap('c1')
  assert.deepEqual(calls.action, ['1'])
  await tap('c2')
  assert.equal(views.get('c0')?.value, '7')
})

test('a press meant for the old content does nothing after a page opens', async () => {
  const { calls, down, up, tap, clock } = setup({ a: number, b: number, c: number })
  await flush()
  await tap('c0')
  clock.advance(100)
  down('c0')
  up('c0')
  await flush()
  assert.deepEqual(calls.action, [])
})

test('a finger that was already down when the page changed is ignored', async () => {
  const { calls, down, up, tap, clock } = setup({ a: number, b: number, c: number })
  await flush()
  clock.advance(400)
  down('c1')
  await tap('c0')
  clock.advance(400)
  up('c1')
  await flush()
  assert.deepEqual(calls.action, [])
})

test('an action in progress is not started twice', async () => {
  const { calls, down, up, tap, clock } = setup({ a: number, b: number, c: number })
  await flush()
  await tap('c0')
  clock.advance(400)
  for (let i = 0; i < 2; i++) {
    down('c0')
    up('c0')
  }
  for (let i = 0; i < 5; i++) await flush()
  assert.deepEqual(calls.action, ['0'])
})

test('pages close when idle and survive the host blanking keys for a moment', async () => {
  const { views, runtime, contexts, appear, tap, tick } = setup({ a: number, b: number, c: number })
  await flush()
  await tap('c0')
  contexts.forEach((_, index) => runtime.handle({ event: 'willDisappear', context: `c${index}`, device: 'd' }))
  await tick(1)
  appear()
  assert.equal(views.get('c2')?.label, 'Back')
  await tick(50)
  assert.equal(views.get('c2')?.value, '7')
})

test('slot gestures override the widget, so a hold can keep the original shortcut', async () => {
  const hold: Effect = { do: 'open', target: 'https://example.com' }
  const { calls, views, down, up, clock } = setup({ a: { widget: 'number', hold }, b: number })
  await flush()
  clock.advance(400)
  down('c0')
  clock.advance(500)
  up('c0')
  await flush()
  assert.deepEqual(calls.performed, [hold])
  assert.equal(views.get('c0')?.value, '7')
})

test('a reload keeps the data of unchanged slots and drops a page that is gone', async () => {
  const { calls, views, runtime, configOf, tap } = setup({ a: number, b: number, c: number })
  await flush()
  await tap('c0')
  runtime.setConfig(configOf({ b: number, c: number }))
  assert.equal(calls.load, 1)
  assert.equal(views.get('c0')?.detail, 'No such slot')
  assert.equal(views.get('c1')?.value, '7')
})

test('unchanged keys are not resent every second, but are after a minute or a reconnect', async () => {
  const { calls, runtime, tick } = setup({ a: number })
  await tick(2)
  const before = calls.images
  await tick(30)
  assert.equal(calls.images, before)
  await tick(40)
  assert.equal(calls.images, before + 1)
  runtime.handle({ event: 'deviceDidConnect' })
  assert.equal(calls.images, before + 2)
})

test('page layout always leaves a way back', () => {
  const items = Array.from({ length: 7 }, (_, index) => ({ view: { value: String(index) } }))
  const shape = (slots: number, index: number) =>
    layoutPage(items, slots, index).map((key) => (!key ? '-' : key === 'back' ? 'Back' : 'more' in key ? key.more : key.view.value))
  assert.deepEqual(shape(6, 0), ['0', '1', '2', '3', '1/2', 'Back'])
  assert.deepEqual(shape(6, 1), ['4', '5', '6', '-', '2/2', 'Back'])
  assert.deepEqual(shape(6, 2), ['0', '1', '2', '3', '1/2', 'Back'])
  assert.deepEqual(shape(2, 0), ['0', 'Back'])
  assert.deepEqual(shape(1, 0), ['Back'])
  assert.deepEqual(shape(8, 0).at(-1), 'Back')
})

test('a slot can open other slots, whose pages stack and unwind one Back at a time', async () => {
  const group = { widget: 'number', tap: { do: 'slots', slots: ['x', 'y'] } }
  const { calls, views, tap } = setup({ a: group, b: number, c: number, x: { widget: 'number', options: { id: 'x2' } }, y: { widget: 'number', options: { id: 'y' } } }, { keys: ['a', 'b', 'c'] })
  await flush()
  assert.equal(calls.load, 1, 'slots that are not visible are not polled')
  await tap('c0')
  assert.equal(calls.load, 3)
  assert.deepEqual([views.get('c0')?.value, views.get('c2')?.label], ['7', 'Back'])
  await tap('c1')
  assert.equal(views.get('c1')?.value, 'item 1')
  await tap('c2')
  assert.equal(views.get('c1')?.value, '7')
  assert.equal(views.get('c2')?.label, 'Back')
  await tap('c2')
  assert.equal(views.get('c2')?.value, '7')
})

test('a press is void when a reload changes what the key does before the release', async () => {
  const open = (target: string) => ({ widget: 'number', tap: { do: 'open', target } })
  const { calls, runtime, configOf, down, up, clock } = setup({ a: open('https://example.com/a') })
  await flush()
  clock.advance(400)
  down('c0')
  runtime.setConfig(configOf({ a: open('https://example.com/b') }))
  up('c0')
  await flush()
  assert.deepEqual(calls.performed, [])
})

test('devices do not disturb each other, and a disconnected one goes quiet', async () => {
  const { calls, runtime, down, up, tap, clock, views } = setup({ a: { widget: 'number', hold: { do: 'refresh' } }, b: number, c: number })
  const other = (event: 'keyDown' | 'keyUp') => runtime.handle({ event, context: 'other', device: 'e' })
  runtime.handle({ event: 'willAppear', context: 'other', device: 'e', payload: { settings: { slot: 'b' }, coordinates: { column: 0, row: 0 } } })
  await flush()
  clock.advance(400)
  other('keyDown')
  await tap('c0')
  assert.equal(views.get('c2')?.label, 'Back')
  other('keyUp')
  await flush()
  assert.equal(views.get('other')?.label, 'Back', 'the other deck still got its tap')
  await tap('c2')
  const loads = calls.load
  clock.advance(400)
  down('c0')
  runtime.handle({ event: 'deviceDidDisconnect', device: 'd' })
  clock.advance(1000)
  up('c0')
  await flush()
  assert.equal(calls.load, loads)
})

test('a key that leaves an open page moves the others, and old presses are void', async () => {
  const { views, runtime, tap } = setup({ a: number, b: number, c: number }, { items: 5 })
  await flush()
  await tap('c0')
  assert.deepEqual([views.get('c1')?.label, views.get('c2')?.label], ['More', 'Back'])
  runtime.handle({ event: 'willDisappear', context: 'c2', device: 'd' })
  assert.equal(views.get('c1')?.label, 'Back')
})

test('a page closes when the deck app moves on to other keys, although they are ours too', async () => {
  const { views, runtime, tap, clock } = setup({ a: number, b: number, c: number, other: { widget: 'number', options: { id: 'other' } } }, { keys: ['a', 'b', 'c'] })
  await flush()
  await tap('c0')
  assert.equal(views.get('c2')?.label, 'Back')
  for (const context of ['c0', 'c1', 'c2']) runtime.handle({ event: 'willDisappear', context, device: 'd' })
  runtime.handle({ event: 'willAppear', context: 'new', device: 'd', payload: { settings: { slot: 'other' }, coordinates: { column: 0, row: 0 } } })
  runtime.tick()
  clock.advance(4000)
  runtime.tick()
  await flush()
  assert.equal(views.get('new')?.value, '7')
})

test('Back sits on the last key, and the host counts rows from the bottom', async () => {
  const { views, runtime, tap } = setup({ a: number, b: number }, { keys: ['a'] })
  runtime.handle({ event: 'willAppear', context: 'top', device: 'd', payload: { settings: { slot: 'b' }, coordinates: { column: 4, row: 2 } } })
  await flush()
  await tap('c0')
  assert.deepEqual([views.get('top')?.value, views.get('c0')?.label], ['item 0', 'Back'])
})
