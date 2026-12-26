import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Io } from '../src/core/contracts.ts'
import { entry } from '../src/core/instance.ts'
import { metric } from '../src/widgets/metric.ts'

async function setup(t: TestContext, fetch: Io['fetch']): Promise<Io> {
  const dataDir = await mkdtemp(join(tmpdir(), 'metric-'))
  t.after(() => rm(dataDir, { recursive: true }))
  return {
    dataDir,
    now: () => 0,
    helper: async () => assert.fail(),
    exec: async () => assert.fail(),
    secret: async () => 'fixture',
    fetch,
  }
}
const options = metric.options.parse({
  url: 'https://example.com',
  path: 'items.0',
  everySeconds: 15,
  headers: { Authorization: { secret: 'key', prefix: 'Bearer ' } },
})

test('missing and nonnumeric values go stale, gaps persist after sleep and restart', async (t) => {
  const io = await setup(t, async () => Response.json({ items: [4] }))
  const result = entry(metric).create(options, io)
  assert.ok(result.ok)
  const widget = result.instance
  await widget.refresh()
  io.now = () => 15000
  io.fetch = async () => Response.json({})
  await widget.refresh()
  assert.equal(widget.view(15000).notice, 'stale')
  assert.deepEqual(widget.view(15000).spark, [4, null])
  io.now = () => 30000
  io.fetch = async () => Response.json({ items: ['4'] })
  await assert.rejects(metric.load(options, io), /not a number/)
  io.now = () => 60000
  io.fetch = async () => Response.json({ items: [6] })
  const reading = await metric.load(options, { ...io })
  const scope = { options, now: io.now() }
  assert.deepEqual(metric.view(reading, scope).spark, [4, null, null, null, 6])
  assert.equal(metric.page?.(reading, scope)[2]?.view.value, '5')
})

test('auth remains on original endpoint and failures never echo headers or bodies', async (t) => {
  assert.equal(metric.options.safeParse({ ...options, url: 'http://example.com' }).success, false)
  assert.equal(metric.options.safeParse({ ...options, headers: { Authorization: 'fixture' } }).success, false)
  const io = await setup(t, async (_, init) => {
    assert.equal(init?.redirect, 'error')
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer fixture')
    return Response.redirect('https://other.example.com')
  })
  await assert.rejects(metric.load(options, io), /Redirect blocked/)
  io.fetch = async () => {
    throw Error('fixture')
  }
  await assert.rejects(metric.load(options, io), { message: 'Metric request failed' })
  io.fetch = async () => Response.json({})
  await assert.rejects(metric.load(options, io), /path missing/)
  io.fetch = async () => new Response('x'.repeat(1048577))
  await assert.rejects(metric.load(options, io), /exceeds/)
})

test('keys with the same source share one history without doubling or shortening it', async (t) => {
  const io = await setup(t, async () => Response.json({ items: [1] }))
  const short = { ...options, history: 2 }
  const values = async (o: typeof options) => {
    const reading = await metric.load(o, io)
    return reading.state === 'ready' ? reading.value.history.length : reading.state
  }
  for (let i = 0; i < 6; i++) {
    io.now = () => i * 15000
    assert.equal(await values(short), Math.min(2, i + 1))
    assert.equal(await values(options), i + 1)
  }
})

test('a damaged history is set aside and the number still shows', async (t) => {
  const io = await setup(t, async () => Response.json({ items: [1] }))
  await metric.load(options, io)
  const dir = join(io.dataDir, 'metrics')
  const [file = ''] = await readdir(dir)
  await writeFile(join(dir, file), '')
  const readings = await Promise.all([metric.load(options, io), metric.load({ ...options, history: 2 }, io)])
  assert.deepEqual(readings.map(({ state }) => state), ['ready', 'ready'])
  assert.deepEqual((await readdir(dir)).sort(), [file, file + '.damaged'])
})
