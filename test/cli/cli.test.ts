import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'

const bin = fileURLToPath(new URL('../../bin/opendeck.mjs', import.meta.url))

const setup = (t: TestContext) => {
  const dir = mkdtempSync(join(tmpdir(), 'opendeck-cli-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = join(dir, 'home')
  const run = (...args: string[]) => spawnSync(process.execPath, [bin, ...args], { env: { ...process.env, OPENDECK_HOME: home }, encoding: 'utf8' })
  return { dir, home, run }
}

test('init creates a private, valid config once', (t) => {
  const { home, run } = setup(t)
  assert.equal(run('init').status, 0)
  assert.equal(statSync(home).mode & 0o777, 0o700)
  assert.equal(statSync(join(home, 'config.json')).mode & 0o777, 0o600)
  assert.equal(run('validate').status, 0, run('validate').stdout)
  writeFileSync(join(home, 'config.json'), '{"version":1}')
  assert.equal(run('init').status, 1)
  assert.equal(readFileSync(join(home, 'config.json'), 'utf8'), '{"version":1}')
})

test('validate names every problem and exits 1', (t) => {
  const { dir, run } = setup(t)
  const file = join(dir, 'config.json')
  writeFileSync(file, JSON.stringify({ version: 1, slots: {
    a: { widget: 'ghost' }, b: { widget: 'metric', options: { url: 'http://example.com', path: 'x' } },
    c: { widget: 'shortcut', tap: { do: 'run', action: 'launch' } }, d: { widget: 'shortcut', tap: { do: 'page' } },
  } }))
  const result = run('validate', '--json', '--config', file)
  assert.equal(result.status, 1)
  const { problems } = JSON.parse(result.stdout)
  for (const id of ['a', 'b', 'c', 'd']) assert.ok(problems.some((problem: string) => problem.startsWith(`slots.${id}`)), id)
})

test('the demo preview is the same picture on every run and needs no setup', (t) => {
  const { dir, run } = setup(t)
  const pictures = ['one.png', 'two.png'].map((name) => {
    const result = run('preview', '--demo', '--out', join(dir, name))
    assert.equal(result.status, 0, result.stderr)
    return readFileSync(join(dir, name))
  })
  assert.ok(pictures[0]?.equals(pictures[1] ?? Buffer.alloc(0)))
})

test('no command overwrites a file that is not its own', (t) => {
  const { dir, run } = setup(t)
  const config = join(dir, 'config.json')
  const schema = join(dir, 'config.schema.json')
  writeFileSync(schema, 'mine')
  assert.equal(run('init', '--config', config).status, 0)
  assert.equal(readFileSync(schema, 'utf8'), 'mine')
  const before = readFileSync(config, 'utf8')
  assert.equal(run('preview', '--demo', '--config', config, '--out', config).status, 1)
  assert.equal(readFileSync(config, 'utf8'), before)
})
