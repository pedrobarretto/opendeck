import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { listProfiles } from '../../src/cli/deck-app.ts'
import { stageProfile } from '../../src/cli/profile.ts'
import { parseConfig } from '../../src/core/config.ts'
import { SLOT_ACTION } from '../../src/core/ids.ts'

const native = (name: string) => ({
  ActionID: `id-${name}`, Controller: '', Name: name, Settings: { path: `/Applications/${name}.app`, nested: { keep: null } },
  State: 0, States: [{ Image: `${name}.png`, Title: '' }], UUID: 'com.example.open',
})

test('staging replaces only the named keys of a copy', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'opendeck-profile-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const id = '00000000-0000-0000-0000-000000000000'
  const source = join(dir, 'profiles', `${id}.sdProfile`)
  mkdirSync(join(source, 'Images'), { recursive: true })
  writeFileSync(join(source, 'Images', 'Mail.png'), 'pixels')
  const manifest = JSON.stringify({
    // The app counts rows from the bottom, so row 2 is the top one.
    Actions: { '0,2': native('Mail'), '1,2': native('Music'), '4,0': native('Chat') },
    AppIdentifier: 'com.example.app', DeviceModel: 'model', DeviceUUID: 'D6-Pro', Name: 'Everyday',
    Pages: { Current: `${id}.sdProfile`, Pages: [`${id}.sdProfile`] }, Version: '1.0',
  })
  writeFileSync(join(source, 'manifest.json'), manifest)

  const parsed = parseConfig(JSON.stringify({ version: 1, slots: { a: { widget: 'shortcut' } }, deck: [{ native: 'Mail' }, { slot: 'a' }, null, null, null, { slot: 'a' }] }))
  assert.ok(parsed.ok)
  const outDir = join(dir, 'staging')
  const staged = stageProfile({ source, outDir, config: parsed.config, name: 'OpenDeck' })

  const copy = JSON.parse(readFileSync(join(staged.dir, 'manifest.json'), 'utf8'))
  assert.deepEqual(copy.Actions['0,2'], native('Mail'))
  assert.deepEqual(copy.Actions['4,0'], native('Chat'))
  assert.equal(copy.Actions['1,2'].UUID, SLOT_ACTION)
  assert.deepEqual(copy.Actions['0,1'].Settings, { slot: 'a' })
  assert.deepEqual([staged.replaced, staged.kept], [['1,2'], 2])
  assert.equal(copy.Name, 'OpenDeck')
  assert.equal(copy.AppIdentifier, undefined, 'the copy never switches itself on')
  assert.ok(staged.dir.endsWith(copy.Pages.Current) && !copy.Pages.Current.includes(id))
  assert.equal(readFileSync(join(staged.dir, 'Images', 'Mail.png'), 'utf8'), 'pixels')

  assert.equal(readFileSync(join(source, 'manifest.json'), 'utf8'), manifest, 'the source is untouched')
  assert.deepEqual(readdirSync(join(dir, 'profiles')), [`${id}.sdProfile`])
  assert.deepEqual(listProfiles(join(dir, 'profiles')).map(({ id, keys }) => [id, keys]), [[id, 3]])
})
