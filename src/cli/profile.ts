import { randomUUID } from 'node:crypto'
import { chmodSync, cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Config } from '../core/config.ts'
import { coordinatesOf } from '../core/grid.ts'
import { SLOT_ACTION } from '../core/ids.ts'
import { readProfile } from './deck-app.ts'

const slotAction = (slot: string) => ({
  ActionID: randomUUID(),
  Controller: 'Keypad',
  Name: 'Slot',
  Settings: { slot },
  State: 0,
  States: [{ Image: '', Title: '' }],
  UUID: SLOT_ACTION,
})

/**
 * Copies a deck app profile into `outDir` under a new id and puts the config's
 * slots on the keys its `deck` names. All other keys, and the source, stay as they are.
 */
export const stageProfile = (options: { source: string; outDir: string; config: Config; name: string }) => {
  const source = readProfile(options.source)
  const slots = (options.config.deck ?? []).flatMap((key, index) => {
    const { column, row } = coordinatesOf(index)
    return key && 'slot' in key ? [{ slot: key.slot, at: `${column},${row}` }] : []
  })
  if (slots.length === 0) throw new Error('The config has no "deck" with slots, so there is nothing to place.')

  const file = `${randomUUID().toUpperCase()}.sdProfile`
  const dir = join(options.outDir, file)
  mkdirSync(options.outDir, { recursive: true, mode: 0o700 })
  // Real copies only: a link back into the source would let a write reach the original.
  const manifestFile = join(options.source, 'manifest.json')
  cpSync(options.source, dir, { recursive: true, dereference: true, filter: (path) => path !== manifestFile && !path.endsWith('.bak') })
  chmodSync(dir, 0o700)

  const { AppIdentifier: _, AppIdentifier0: _0, AppIdentifier1: _1, AppIdentifier2: _2, ...rest } = source
  const manifest = {
    ...rest,
    // Without app identifiers the copy never switches itself on.
    Name: options.name,
    Actions: { ...source.Actions, ...Object.fromEntries(slots.map(({ slot, at }) => [at, slotAction(slot)])) },
    Pages: { ...source.Pages, Current: file, Pages: [file] },
  }
  try {
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 4), { mode: 0o600, flag: 'wx' })
  } catch (error) {
    rmSync(dir, { recursive: true, force: true })
    throw error
  }
  const replaced = slots.filter(({ at }) => source.Actions[at]).map(({ at }) => at)
  return { dir, placed: slots, replaced, kept: Object.keys(source.Actions).length - replaced.length }
}
