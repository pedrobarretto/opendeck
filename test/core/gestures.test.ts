import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Gesture } from '../../src/core/contracts.ts'
import { createGestures } from '../../src/core/gestures.ts'
import { fakeClock } from './helpers.ts'

const setup = (configured: Gesture[]) => {
  const clock = fakeClock()
  const fired: Gesture[] = []
  const gestures = createGestures({
    timers: clock.timers,
    timing: () => ({ holdMs: 500, doubleMs: 280 }),
    has: (_, gesture) => configured.includes(gesture),
    fire: (_, gesture) => fired.push(gesture),
  })
  return { clock, fired, gestures }
}

test('a tap fires on release, at once when the key has no double', () => {
  const { fired, gestures } = setup(['tap', 'hold'])
  gestures.down('a')
  assert.deepEqual(fired, [])
  gestures.up('a')
  assert.deepEqual(fired, ['tap'])
})

test('a hold fires once while pressed and swallows the release', () => {
  const { clock, fired, gestures } = setup(['tap', 'hold'])
  gestures.down('a')
  clock.advance(500)
  assert.deepEqual(fired, ['hold'])
  clock.advance(5000)
  gestures.up('a')
  assert.deepEqual(fired, ['hold'])
})

test('without a hold a slow press is still a tap', () => {
  const { clock, fired, gestures } = setup(['tap'])
  gestures.down('a')
  clock.advance(3000)
  gestures.up('a')
  assert.deepEqual(fired, ['tap'])
})

test('a double never also taps, and a lone tap waits for the window', () => {
  const { clock, fired, gestures } = setup(['tap', 'double'])
  gestures.down('a')
  gestures.up('a')
  gestures.down('a')
  gestures.up('a')
  clock.advance(1000)
  assert.deepEqual(fired, ['double'])
  gestures.down('a')
  gestures.up('a')
  assert.deepEqual(fired, ['double'])
  clock.advance(280)
  assert.deepEqual(fired, ['double', 'tap'])
})

test('stray, repeated and cancelled events do nothing', () => {
  const { clock, fired, gestures } = setup(['tap', 'hold', 'double'])
  gestures.up('a')
  gestures.down('b')
  clock.advance(400)
  gestures.down('b')
  gestures.void(['b'])
  clock.advance(1000)
  gestures.up('b')
  clock.advance(1000)
  assert.deepEqual(fired, [])
  gestures.down('c')
  gestures.cancel('c')
  gestures.up('c')
  clock.advance(1000)
  assert.deepEqual(fired, [])
})
