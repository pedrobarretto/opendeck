import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildPlugin } from '../../scripts/build.ts'
import { deckApp } from '../../src/cli/deck-app.ts'
import { installPlugin, uninstallPlugin } from '../../src/cli/install.ts'
import { PLUGIN_FOLDER, SLOT_ACTION } from '../../src/core/ids.ts'
import { createSimHost } from '../../src/sim/host.ts'

/** The deck app's own Node when it is installed, because that is what runs the plugin. */
const node = existsSync(deckApp.node) ? deckApp.node : process.execPath

const png = (command: { payload?: { image?: unknown } }) => {
  const image = command.payload?.image
  assert.ok(typeof image === 'string')
  const [type, data = ''] = image.split(',')
  assert.equal(type, 'data:image/png;base64')
  const bytes = Buffer.from(data, 'base64')
  assert.equal(bytes.toString('latin1', 1, 4), 'PNG')
  return image
}

test('the built plugin installs, draws, navigates, reloads its config and exits with the host', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'opendeck-package-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const previousHome = process.env.OPENDECK_HOME
  process.env.OPENDECK_HOME = join(dir, 'home')
  t.after(() => {
    if (previousHome === undefined) delete process.env.OPENDECK_HOME
    else process.env.OPENDECK_HOME = previousHome
  })

  const built = await buildPlugin({ outDir: join(dir, 'dist') })
  const helper = join(built, 'plugin/OpenDeck Helper.app/Contents/MacOS/OpenDeck Helper')
  assert.equal(execFileSync(helper, ['version'], { encoding: 'utf8' }), '{"version":1}')
  const manifest = JSON.parse(readFileSync(join(built, 'manifest.json'), 'utf8'))
  assert.equal(manifest.Actions[0].UUID, SLOT_ACTION)
  for (const image of [manifest.Icon, manifest.CategoryIcon, manifest.Actions[0].Icon, manifest.Actions[0].States[0].Image]) {
    assert.ok(existsSync(join(built, `${image}.png`)), image)
  }
  assert.ok(existsSync(join(built, manifest.CodePathMac)))
  assert.ok(existsSync(join(built, manifest.Actions[0].PropertyInspectorPath)))

  const pluginsDir = join(dir, 'plugins')
  assert.equal(installPlugin({ built, pluginsDir }).backup, undefined)
  const again = installPlugin({ built, pluginsDir })
  assert.ok(again.backup && existsSync(join(again.backup, 'manifest.json')), 'a reinstall keeps the old version')

  const home = join(dir, 'home')
  const configFile = join(home, 'config.json')
  const reply = JSON.stringify({ view: { value: '1' }, page: [{ view: { value: 'inside' } }] })
  const script = join(dir, 'widget.mjs')
  writeFileSync(script, `console.log(${JSON.stringify(reply)})`)
  const external = { widget: 'external', options: { command: [process.execPath, script] }, tap: { do: 'page' } }
  const write = (slots: unknown) => writeFileSync(configFile, JSON.stringify({ version: 1, slots }))
  write({ one: external, two: { widget: 'shortcut', options: { label: 'Two' } } })

  const host = await createSimHost()
  t.after(() => host.close())
  const registered = host.next((command) => command.event === 'registerPlugin')
  const child = spawn(node, [join(pluginsDir, PLUGIN_FOLDER, manifest.CodePathMac), '-port', String(host.port), '-pluginUUID', 'sim', '-registerEvent', 'registerPlugin', '-info', '{}'], {
    env: { HOME: dir, PATH: '/usr/bin:/bin', OPENDECK_HOME: home },
    stdio: 'inherit',
  })
  t.after(() => child.kill('SIGKILL'))
  assert.equal((await registered).uuid, 'sim')

  const image = (context: string) => host.next((command) => command.event === 'setImage' && command.context === context)
  const appear = (context: string, slot: string, column: number) =>
    host.send({ event: 'willAppear', action: SLOT_ACTION, context, device: 'd', payload: { settings: { slot }, coordinates: { column, row: 0 } } })
  const press = (context: string) => {
    for (const event of ['keyDown', 'keyUp']) host.send({ event, action: SLOT_ACTION, context, device: 'd', payload: {} })
  }

  const second = image('b')
  appear('a', 'one', 0)
  appear('b', 'two', 1)
  const home2 = png(await second)
  // The external program has answered when its key no longer looks as it did at first. This looks at
  // everything received, because on a busy Mac the answer can arrive together with the other key's image.
  const looksOfA = () => new Set(host.received.filter((command) => command.event === 'setImage' && command.context === 'a').map(png)).size
  while (looksOfA() < 2) await image('a')

  const paged = image('b')
  press('a')
  const back = png(await paged)
  assert.notEqual(back, home2, 'the page redraws the other OpenDeck key as Back')
  await new Promise((resolve) => setTimeout(resolve, 400))
  const returned = image('b')
  press('b')
  assert.equal(png(await returned), home2)

  const panel = host.next((command) => command.event === 'sendToPropertyInspector')
  host.send({ event: 'sendToPlugin', action: SLOT_ACTION, context: 'a', payload: { request: 'slots' } })
  assert.deepEqual((await panel).payload?.slots, [{ id: 'one', widget: 'external' }, { id: 'two', widget: 'shortcut' }])

  const before = host.received.length
  writeFileSync(configFile, '{ broken')
  await new Promise((resolve) => setTimeout(resolve, 500))
  assert.equal(host.received.slice(before).filter((command) => command.event === 'setImage' && command.context === 'b').length, 0, 'a broken edit changes nothing')

  const changed = image('b')
  write({ one: external, two: { widget: 'shortcut', options: { label: 'Changed' } } })
  assert.notEqual(png(await changed), home2)

  const exited = new Promise((resolve) => child.once('exit', resolve))
  await host.close()
  assert.equal(await exited, 0)
  assert.ok(uninstallPlugin({ pluginsDir })?.backup)
  assert.ok(!existsSync(join(pluginsDir, PLUGIN_FOLDER)))
  assert.ok(existsSync(configFile), 'uninstall keeps the config')
})
