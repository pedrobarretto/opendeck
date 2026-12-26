import { existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47])

/** Replaces pictures only: `--out` on a config, a note or a profile must not destroy it. */
export const checkPngTarget = (file: string) => {
  if (existsSync(file) && !readFileSync(file).subarray(0, 4).equals(PNG)) {
    throw new Error(`${file} exists and is not a PNG. Choose another --out.`)
  }
}

export const writePng = (file: string, png: Uint8Array) => {
  checkPngTarget(file)
  // Written next to the real file, so a viewer never sees half a picture.
  const target = existsSync(file) ? realpathSync(file) : file
  const partial = `${target}.${randomUUID()}`
  writeFileSync(partial, png, { mode: 0o600, flag: 'wx' })
  renameSync(partial, target)
}
