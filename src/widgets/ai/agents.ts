import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { defineWidget, type Io, type Reading } from '../../core/contracts.ts'
import { expandHome } from '../../core/paths.ts'
import { isAlive } from '../../core/process.ts'
import { clockTime, noticeDetail } from '../notice.ts'
import { duration } from './time.ts'

const options = z.object({
  databases: z.array(z.string().min(1)).min(1).optional(),
  maxAgeMinutes: z.number().positive().default(180),
  hideTitles: z.boolean().default(false),
})

const timestamp = z.iso.datetime({ offset: true }).transform(Date.parse)
const row = z.object({
  id: z.string().min(1),
  title: z.string(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  status: z.enum(['working', 'waiting']),
  startedAt: timestamp.nullable(),
  updatedAt: timestamp,
})

// Match T3's live-run partial index. A waiting run alone need not be waiting on a human.
const query = (hideTitles: boolean) => `
SELECT r.run_id AS id, ${hideTitles ? "''" : 't.title'} AS title, r.provider,
       json_extract(r.payload_json, '$.modelSelection.model') AS model,
       json_extract(r.payload_json, '$.startedAt') AS startedAt,
       t.updated_at AS updatedAt,
       CASE WHEN EXISTS (
         SELECT 1 FROM orchestration_v2_projection_runtime_requests q
         WHERE q.thread_id = r.thread_id AND q.status = 'pending'
           AND q.kind IN ('command','user_input','file_change','approval','permission')
       ) THEN 'waiting' ELSE 'working' END AS status
FROM orchestration_v2_projection_runs r
JOIN orchestration_v2_projection_threads t ON t.thread_id = r.thread_id
WHERE r.status IN ('queued','preparing','starting','running','waiting')
  AND r.status IN ('running','waiting') AND r.completed_at IS NULL
  AND t.archived_at IS NULL AND t.deleted_at IS NULL
ORDER BY t.updated_at DESC`

const exists = (path: string) => stat(path).then(() => true, (error: unknown) => {
  if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false
  throw error
})

/** T3 Code writes its process id next to the database. Runs left by a crash are not working any more. */
async function serverStopped(database: string) {
  const text = await readFile(join(dirname(database), 'server-runtime.json'), 'utf8').catch(() => undefined)
  if (text === undefined) return false
  try {
    return !isAlive(z.object({ pid: z.int().positive() }).parse(JSON.parse(text)).pid)
  } catch {
    return false
  }
}

async function readDatabase(path: string, hide: boolean, io: Io) {
  if (!await exists(path)) return undefined
  if (await serverStopped(path)) return []
  // Without its log a WAL database cannot be opened read-only, unless SQLite may assume that nobody writes.
  const source = await exists(path + '-wal') ? path : pathToFileURL(path).href + '?immutable=1'
  let output: string
  try {
    output = await io.exec('/usr/bin/sqlite3', ['-init', '/dev/null', '-readonly', '-json', source, query(hide)])
  } catch (error) {
    const reason = error instanceof Error && 'stderr' in error ? error.stderr : String(error)
    if (/no such (table|column)|malformed JSON/i.test(String(reason))) {
      throw new Error('T3 Code database schema changed')
    }
    throw new Error('Cannot read T3 Code database. Check permissions and SQLite availability.')
  }
  // sqlite3 emits no bytes for a successful SELECT with no rows.
  try {
    return row.array().parse(JSON.parse(output.trim() || '[]'))
  } catch {
    throw new Error('T3 Code database schema changed or returned invalid data')
  }
}

function sessionsFrom(rows: z.output<typeof row>[], cutoff: number) {
  return rows.filter(r => Math.max(r.updatedAt, r.startedAt ?? 0) >= cutoff)
    .map(({ updatedAt, ...session }) => ({
      ...session, observedSince: session.startedAt === null ? updatedAt : null,
    }))
}

type Activity = { working: number; waiting: number; sessions: ReturnType<typeof sessionsFrom> }

async function load(config: z.output<typeof options>, io: Io): Promise<Reading<Activity>> {
  const rows = []
  const paths = config.databases ?? [join(homedir(), '.t3/userdata/statev2.sqlite')]
  for (const path of new Set(paths.map(path => resolve(expandHome(path))))) {
    const result = await readDatabase(path, config.hideTitles, io)
    if (!result) return { state: 'unconfigured', hint: 'Install T3 Code or set databases to its statev2.sqlite path.' }
    rows.push(...result)
  }
  const at = io.now()
  const sessions = sessionsFrom(rows, at - config.maxAgeMinutes * 60000)
  if (!sessions.length) return { state: 'empty', at }
  const waiting = sessions.filter(s => s.status === 'waiting').length
  return { state: 'ready', at, value: { sessions, waiting, working: sessions.length - waiting } }
}

export const agents = defineWidget({
  type: 'ai-agents', summary: 'Working agents and human requests in T3 Code', options, every: 15000,
  load, gestures: { tap: { do: 'page' } },
  view(reading) {
    if (!('value' in reading)) return { label: 'Agents', icon: 'agents', notice: reading.state, detail: noticeDetail(reading) }
    const { working, waiting } = reading.value
    return { label: 'Agents', value: String(working), icon: 'agents', live: working > 0,
      detail: reading.state === 'stale' ? clockTime(reading.at) : waiting ? `${waiting} waiting` : 'working',
      notice: reading.state === 'stale' ? 'stale' : undefined, tone: waiting ? 'warn' : 'accent' }
  },
  page(reading, { options, now }) {
    if (!('value' in reading)) return []
    return reading.value.sessions.map((s, i) => {
      const since = s.startedAt ?? s.observedSince
      return { view: {
        label: options.hideTitles || !s.title ? `Agent ${i + 1}` : s.title.slice(0, 14),
        value: s.status === 'waiting' ? 'Wait' : 'Work',
        detail: since === null ? '?' : (s.startedAt === null ? 'seen ' : 'run ') + duration(now - since),
        tone: s.status === 'waiting' ? 'warn' : 'accent',
        notice: reading.state === 'stale' ? 'stale' : undefined,
      }, tap: { do: 'none' } }
    })
  },
})
