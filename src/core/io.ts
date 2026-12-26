import { execFile } from 'node:child_process'
import type { Io } from './contracts.ts'
import { runHelper } from './helper.ts'
import { paths } from './paths.ts'

const KEYCHAIN_SERVICE = 'OpenDeck'
const NOT_FOUND = 44
const DEFAULT_TIMEOUT_MS = 10_000

type ExecError = Error & { code: string | number | undefined; stderr: string }
export const isExecError = (error: unknown): error is ExecError => error instanceof Error && 'stderr' in error && 'code' in error

export const exec: Io['exec'] = (file, args, options = {}) =>
  new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      { timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout)
        // Arguments can hold private values, so they stay out of the message.
        const reason = error.killed ? 'timed out' : `failed (${error.code ?? 'signal'})`
        reject(Object.assign(new Error(`${file.split('/').at(-1)} ${reason}`), { code: error.code, stderr }))
      },
    )
    // The child may exit before it reads its input.
    child.stdin?.on('error', () => {})
    child.stdin?.end(options.input ?? '')
  })

export const readSecret: Io['secret'] = async (name) => {
  try {
    return (await exec('/usr/bin/security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', name, '-w'])).trimEnd()
  } catch (error) {
    if (isExecError(error) && error.code === NOT_FOUND) return undefined
    throw error
  }
}

/** `-w` as the last argument makes `security` ask for the value itself, so it never appears in a process list. */
export const secretPromptArgs = (name: string) => ['add-generic-password', '-U', '-s', KEYCHAIN_SERVICE, '-a', name, '-w']
export const secretDeleteArgs = (name: string) => ['delete-generic-password', '-s', KEYCHAIN_SERVICE, '-a', name]

export const createIo = (options: { helperApp: string }): Io => ({
  now: Date.now,
  exec,
  fetch: (url, init) => fetch(url, { signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS), ...init }),
  secret: readSecret,
  helper: (args, limits) => runHelper(options.helperApp, args, limits),
  dataDir: paths().data,
})
