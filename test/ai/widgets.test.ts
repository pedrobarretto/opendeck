import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Io } from '../../src/core/contracts.ts'
import { exec } from '../../src/core/io.ts'
import { agents, quota } from '../../src/widgets/ai/index.ts'

const now = Date.parse('2026-01-01T12:00:00Z')
async function fixture(t: TestContext, exec: Io['exec']): Promise<Io> {
  const dataDir = await mkdtemp(join(tmpdir(), 'deck-test-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  return { dataDir, exec, now: () => now, fetch: async () => assert.fail(), secret: async () => assert.fail(), helper: async () => assert.fail() }
}

const options = quota.options.parse({ provider: 'codex' })
const first = { resources: { session: { used: 0 }, weekly: { remaining: 31, resetsAt: '2026-01-01T12:12:00Z' } } }
const snapshot = (providers: unknown) => JSON.stringify({ schema: 'openusage.limits.v2', providers })

test('unknown is distinct from zero and both stale signals propagate', async t => {
  const session = { ...options, window: 'session' as const }
  for (const flags of [{ stale: true }, { expiresAt: '2026-01-01T11:00:00Z' }]) {
    const io = await fixture(t, async () => snapshot({ 'codex@example1': { ...first, ...flags } }))
    const r = await quota.load(session, io)
    assert.equal(r.state, 'stale')
    assert.equal(quota.view(r, { options: session, now }).value, '?')
    assert.equal(quota.view(r, { options: { ...session, show: 'used' }, now }).value, '0%')
  }
})

test('account selection, reset time, switching by stable key and disappearance', async t => {
  const a = { 'codex@example1': first }
  const b = { 'codex@example2': { resources: { weekly: { remaining: 10 } } } }
  let raw = snapshot({ ...a, ...b })
  const io = await fixture(t, async () => raw)
  const reading = await quota.load(options, io)
  const view = async (config = options) => quota.view(await quota.load(config, io), { options: config, now }).value
  assert.equal(await view(), '31%')
  assert.equal(await view({ ...options, account: 1 }), '10%')
  assert.equal(await view({ ...options, account: 'codex@example2' }), '10%')
  const badge = async (config: typeof options) => quota.view(await quota.load(config, io), { options: config, now }).badge
  assert.deepEqual([await badge(options), await badge({ ...options, account: 'codex@example2' })], ['#1', undefined])
  const keys = quota.page?.(reading, { options, now })
  assert.equal(keys?.length, 3)
  assert.equal(keys?.[1]?.view.detail, 'weekly · 12m')
  await quota.actions?.['next-account']?.({ options, io, reading })
  assert.equal(await view(), '10%')
  raw = snapshot({ ...b, ...a })
  assert.equal(await view(), '10%')
  raw = snapshot(a)
  assert.equal(await view(), '31%')
  assert.equal((await quota.load({ ...options, account: 'codex@example2' }, io)).state, 'unconfigured')
})

test('missing helper differs from a failed helper', async t => {
  const io = await fixture(t, async () => { throw Object.assign(new Error(), { code: 'ENOENT' }) })
  assert.equal((await quota.load(options, io)).state, 'unconfigured')
  io.exec = async () => { throw new Error('failure') }
  await assert.rejects(quota.load(options, io), /failure/)
})

test('SQLite active runs, human requests, age, hidden titles and missing schema', async t => {
  const run = promisify(execFile)
  const io = await fixture(t, async (file, args) => {
    assert.ok(args.includes('-readonly'))
    return exec(file, args)
  })
  const path = join(io.dataDir, 'fixture.sqlite')
  const config = agents.options.parse({ databases: [path] })
  const sql = (query: string) => run('/usr/bin/sqlite3', ['-init', '/dev/null', path, query])
  assert.equal((await agents.load(config, io)).state, 'unconfigured')
  await sql('CREATE TABLE unrelated(id)')
  await assert.rejects(agents.load(config, io), /schema changed/)
  await sql(`
    CREATE TABLE orchestration_v2_projection_runs(run_id,thread_id,status,completed_at,provider,payload_json);
    CREATE TABLE orchestration_v2_projection_threads(thread_id,title,updated_at,archived_at,deleted_at);
    CREATE TABLE orchestration_v2_projection_runtime_requests(thread_id,status,kind);
  `)
  assert.equal((await agents.load(config, io)).state, 'empty')
  await sql(`
    INSERT INTO orchestration_v2_projection_threads VALUES
      (1,'Fix login form','2026-01-01T11:55:00Z',NULL,NULL),
      (2,'Add search','2026-01-01T11:48:00Z',NULL,NULL),
      (3,'Old','2025-01-01T11:48:00Z',NULL,NULL);
    INSERT INTO orchestration_v2_projection_runs VALUES
      ('a',1,'running',NULL,'example','{"startedAt":"2026-01-01T11:40:00Z","modelSelection":{"model":"demo"}}'),
      ('b',2,'waiting',NULL,NULL,'{}'), ('c',3,'running',NULL,NULL,'{}');
    INSERT INTO orchestration_v2_projection_runtime_requests VALUES
      (1,'resolved','command'),(2,'pending','user_input');
  `)
  const r = await agents.load(config, io)
  assert.equal(r.state, 'ready')
  assert.equal(r.value.working, 1)
  assert.equal(r.value.waiting, 1)
  assert.equal(r.value.sessions[0]?.model, 'demo')
  assert.equal(r.value.sessions[1]?.startedAt, null)
  assert.deepEqual(agents.page?.(r, { options: config, now }).map(k => k.view.detail), ['run 20m', 'seen 12m'])

  // A clean quit removes the log files, and SQLite then refuses a plain read-only open.
  await sql('PRAGMA journal_mode=WAL')
  await rm(path + '-wal', { force: true })
  await rm(path + '-shm', { force: true })
  assert.equal((await agents.load(config, io)).state, 'ready')
  const runtime = join(io.dataDir, 'server-runtime.json')
  await writeFile(runtime, JSON.stringify({ pid: process.pid }))
  assert.equal((await agents.load(config, io)).state, 'ready')
  await writeFile(runtime, JSON.stringify({ pid: 999_999_999 }))
  assert.equal((await agents.load(config, io)).state, 'empty', 'runs left by a crash do not count')
  await rm(runtime)

  const hidden = await agents.load({ ...config, hideTitles: true }, io)
  assert.equal(hidden.state, 'ready')
  assert.ok(hidden.value.sessions.every(s => !s.title))
})

test('a percentage from before the reset is stale, and a bad reply is not quoted', async t => {
  let raw = snapshot({ codex: { resources: { session: { remaining: 3, resetsAt: '2026-01-01T11:59:00Z' } } } })
  const io = await fixture(t, async () => raw)
  assert.equal((await quota.load(options, io)).state, 'stale')
  raw = '{"account":"private-name" oops'
  await assert.rejects(quota.load(options, io), { message: 'OpenUsage reply is not JSON' })
})
