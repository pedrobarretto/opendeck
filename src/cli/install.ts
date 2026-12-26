import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { ensurePrivateDir } from '../core/config-file.ts'
import { PLUGIN_FOLDER } from '../core/ids.ts'
import { home } from '../core/paths.ts'

const required = ['manifest.json', 'plugin/index.mjs', 'plugin/assets/resvg.wasm', 'images/key.png', 'pi/slot.html']

const isOurs = (dir: string) => readFileSync(join(dir, 'manifest.json'), 'utf8').includes('"Name": "OpenDeck"')

const backUp = (dir: string) => {
  const backups = join(home(), 'backups')
  ensurePrivateDir(home())
  ensurePrivateDir(backups)
  const backup = join(backups, `${new Date().toISOString().replace(/[:.]/g, '-')}-${PLUGIN_FOLDER}`)
  cpSync(dir, backup, { recursive: true, verbatimSymlinks: true })
  return backup
}

/** Only our own folder is ever touched, and what was there is kept as a backup. */
export const installPlugin = ({ built, pluginsDir }: { built: string; pluginsDir: string }) => {
  const missing = required.filter((file) => !existsSync(join(built, file)))
  if (missing.length) throw new Error('The built plugin is missing or incomplete. Run `pnpm build` first.')
  if (!isOurs(built)) throw new Error('This is not an OpenDeck build.')

  const target = join(pluginsDir, PLUGIN_FOLDER)
  const incoming = join(pluginsDir, `.${PLUGIN_FOLDER}.${process.pid}`)
  const previous = `${incoming}.previous`
  mkdirSync(pluginsDir, { recursive: true })
  const backup = existsSync(target) ? backUp(target) : undefined
  try {
    cpSync(built, incoming, { recursive: true, verbatimSymlinks: true })
    if (backup) renameSync(target, previous)
    renameSync(incoming, target)
  } catch (error) {
    if (!existsSync(target) && existsSync(previous)) renameSync(previous, target)
    rmSync(incoming, { recursive: true, force: true })
    throw error
  }
  rmSync(previous, { recursive: true, force: true })
  return { target, backup }
}

export const uninstallPlugin = ({ pluginsDir }: { pluginsDir: string }) => {
  const target = join(pluginsDir, PLUGIN_FOLDER)
  if (!existsSync(target)) return undefined
  const backup = backUp(target)
  rmSync(target, { recursive: true, force: true })
  return { target, backup }
}
