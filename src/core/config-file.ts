import { chmodSync, existsSync, mkdirSync, readFileSync, watch } from 'node:fs'
import { basename, dirname } from 'node:path'
import { emptyConfig, parseConfig, type ParsedConfig } from './config.ts'
import { home } from './paths.ts'

const SETTLE_MS = 150

const isMissing = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ENOENT'

export const readConfig = (file: string): ParsedConfig => {
  try {
    return parseConfig(readFileSync(file, 'utf8'))
  } catch (error) {
    if (isMissing(error)) return { ok: true, config: emptyConfig, problems: ['config: no config file yet, run `opendeck init`'] }
    return { ok: false, problems: [`config: cannot read the file (${error instanceof Error ? error.message : 'unknown error'})`] }
  }
}

export const ensurePrivateDir = (dir: string) => {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
}

/** Watches the folder, not the file: editors replace a file instead of writing into it. */
export const watchConfig = (file: string, onChange: (parsed: ParsedConfig) => void) => {
  const dir = dirname(file)
  if (dir === home()) ensurePrivateDir(dir)
  let timer: NodeJS.Timeout | undefined
  const watcher = watch(dir, (_, name) => {
    if (name !== basename(file)) return
    clearTimeout(timer)
    // An editor or a checkout can take the file away for a moment. That is not an empty config.
    timer = setTimeout(() => existsSync(file) && onChange(readConfig(file)), SETTLE_MS)
  })
  return () => {
    clearTimeout(timer)
    watcher.close()
  }
}
