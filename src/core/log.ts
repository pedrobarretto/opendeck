import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

const MAX_BYTES = 512 * 1024

/** One small rotating file. Callers pass causes, never titles, tokens or replies from services. */
export const createLog = (dir: string) => {
  const file = join(dir, 'opendeck.log')
  return (message: string) => {
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > MAX_BYTES) renameSync(file, `${file}.1`)
      appendFileSync(file, `${new Date().toISOString()} ${message}\n`, { mode: 0o600 })
    } catch {
      // Losing a log line must never take the keys down.
    }
  }
}
