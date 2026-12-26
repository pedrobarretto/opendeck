import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { runHelper } from '../../src/core/helper.ts'

/** A shell script in the place of the native program. Only commands that run it directly are tested here. */
const fakeApp = async (t: TestContext, script: string) => {
  const app = await mkdtemp(join(tmpdir(), 'opendeck-test-'))
  t.after(() => rm(app, { recursive: true, force: true }))
  await mkdir(join(app, 'Contents/MacOS'), { recursive: true })
  await writeFile(join(app, 'Contents/MacOS/OpenDeck Helper'), `#!/bin/sh\n${script}\n`, { mode: 0o700 })
  return app
}

test('a missing helper is ENOENT for every kind of command', async () => {
  for (const command of ['calendar', 'devices', 'note']) {
    await assert.rejects(runHelper(join(tmpdir(), 'no-such-helper.app'), [command]), { code: 'ENOENT' })
  }
})

test('direct commands return their output and stop at the timeout', async (t) => {
  assert.equal(await runHelper(await fakeApp(t, 'printf "%s" "$1"'), ['devices']), 'devices')
  await assert.rejects(runHelper(await fakeApp(t, 'exec sleep 5'), ['devices'], { timeoutMs: 100 }), /timed out/)
})
