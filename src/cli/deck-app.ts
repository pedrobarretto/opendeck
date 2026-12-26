import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { exec } from '../core/io.ts'

/** Everything here only reads the deck app. */
const APP = '/Applications/fifine Control Deck.app'
const DATA = join(homedir(), 'Library/Application Support/HotSpot/StreamDock')

export const deckApp = {
  app: APP,
  node: join(APP, 'Contents/Helpers/node20'),
  plugins: join(DATA, 'plugins'),
  profiles: join(DATA, 'profiles'),
}

export const deckAppVersion = async () => {
  if (!existsSync(APP)) return undefined
  const plist = join(APP, 'Contents/Info.plist')
  return (await exec('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', plist])).trim()
}

export const deckAppRunning = async () => {
  try {
    await exec('/usr/bin/pgrep', ['-f', join(APP, 'Contents/MacOS/fifine Control Deck')])
    return true
  } catch {
    return false
  }
}

const actionSchema = z.looseObject({ UUID: z.string() })
export const profileSchema = z.looseObject({
  Name: z.string().default(''),
  DeviceUUID: z.string().default(''),
  Actions: z.record(z.string().regex(/^\d+,\d+$/), actionSchema).default({}),
  Pages: z.looseObject({ Current: z.string(), Pages: z.array(z.string()) }),
})

export const readProfile = (dir: string) => profileSchema.parse(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')))

/** Profile ids, device and key counts. Names and key contents stay out unless a caller asks. */
export const listProfiles = (root = deckApp.profiles) =>
  (existsSync(root) ? readdirSync(root) : [])
    .filter((name) => name.endsWith('.sdProfile') && existsSync(join(root, name, 'manifest.json')))
    .map((name) => {
      const profile = readProfile(join(root, name))
      return { id: name.replace('.sdProfile', ''), dir: join(root, name), name: profile.Name, device: profile.DeviceUUID, keys: Object.keys(profile.Actions).length }
    })
