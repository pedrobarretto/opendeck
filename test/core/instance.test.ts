import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { defineWidget } from '../../src/core/contracts.ts'
import { entry } from '../../src/core/instance.ts'
import { fakeIo, flush } from './helpers.ts'

test('a load from before a failed action does not hide that the state is unknown', async () => {
  const replies: (() => void)[] = []
  const widget = defineWidget({
    type: 'slow',
    summary: 'test',
    options: z.strictObject({}),
    every: 60_000,
    load: async (_, io) => {
      await new Promise<void>((resolve) => replies.push(resolve))
      return { state: 'ready', value: replies.length, at: io.now() }
    },
    view: (reading) => ({ value: reading.state }),
    actions: {
      fail: async () => {
        throw new Error('lost')
      },
    },
  })
  const created = entry(widget).create({}, fakeIo({ now: () => 0 }))
  assert.ok(created.ok)
  const { instance } = created
  const answer = async (work: Promise<void>) => {
    await flush()
    replies.at(-1)?.()
    await work
  }
  await answer(instance.refresh())
  const poll = instance.refresh()
  await assert.rejects(instance.run('fail'), /lost/)
  await answer(poll)
  assert.deepEqual([instance.condition(), instance.dueIn(0)], ['stale', 0])
  await answer(instance.refresh())
  assert.equal(instance.condition(), 'ready')
})
