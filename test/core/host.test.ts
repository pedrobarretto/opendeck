import assert from 'node:assert/strict'
import { test } from 'node:test'
import { connectHost, parseArgs, parseMessage } from '../../src/core/host.ts'
import { createSimHost } from '../../src/sim/host.ts'

test('start arguments come as dashed pairs', () => {
  const parsed = parseArgs(['-port', '1234', '-pluginUUID', 'x', '-registerEvent', 'registerPlugin', '-info', '{}'])
  assert.deepEqual(parsed.data, { port: 1234, pluginUUID: 'x', registerEvent: 'registerPlugin' })
  assert.equal(parseArgs([]).success, false)
})

test('unknown and malformed messages are ignored, odd settings are tolerated', () => {
  assert.equal(parseMessage('nope'), undefined)
  assert.equal(parseMessage('{"event":"dialRotate","context":"a"}'), undefined)
  assert.equal(parseMessage('{"event":"keyDown"}'), undefined)
  const message = parseMessage('{"event":"willAppear","context":"a","device":"d","payload":{"settings":{"slot":3}}}')
  assert.ok(message?.event === 'willAppear')
  assert.equal(message.payload.settings.slot, undefined)
})

test('registers, reconnects after a drop, and gives up when the host is gone', async () => {
  const host = await createSimHost()
  let gone = () => {}
  const isGone = new Promise<void>((resolve) => (gone = resolve))
  const registered = () => host.next((command) => command.event === 'registerPlugin')
  const first = registered()
  connectHost({
    port: host.port, uuid: 'plugin', registerEvent: 'registerPlugin',
    onOpen: () => {}, onMessage: () => {}, onDrop: () => {}, onGone: gone, log: () => {}, retryMs: [20, 20],
  })
  assert.equal((await first).uuid, 'plugin')
  const second = registered()
  host.drop()
  await second
  await host.close()
  await isGone
})

test('an orphan does not join the app that was started after its own', async (t) => {
  const host = await createSimHost()
  t.after(() => host.close())
  let running = true
  let gone = () => {}
  const isGone = new Promise<void>((resolve) => (gone = resolve))
  const first = host.next((command) => command.event === 'registerPlugin')
  connectHost({
    port: host.port, uuid: 'plugin', registerEvent: 'registerPlugin', hostRuns: () => running,
    onOpen: () => {}, onMessage: () => {}, onDrop: () => {}, onGone: gone, log: () => {}, retryMs: [20, 20],
  })
  await first
  running = false
  host.drop()
  await isGone
  assert.equal(host.received.filter((command) => command.event === 'registerPlugin').length, 1)
})
