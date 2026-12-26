import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Io } from './contracts.ts'
import { exec } from './io.ts'

const OPEN = '/usr/bin/open'

/**
 * How a command starts decides whose permissions it has. Started with `open`, the
 * helper is an app of its own and macOS asks for calendar access in its name.
 * Started directly, it shares the Accessibility permission of the deck app.
 */
const viaOpen = async (app: string, args: string[], limits: Parameters<Io['helper']>[1]) => {
  // mkdtemp makes a folder that only this user can enter.
  const folder = await mkdtemp(join(tmpdir(), 'opendeck-'))
  const reply = join(folder, 'reply')
  try {
    await writeFile(reply, '', { mode: 0o600 })
    const failed = await exec(OPEN, ['-n', '-g', '-W', '--stdout', reply, app, '--args', ...args], limits).then(
      () => undefined,
      (error: unknown) => ({ error }),
    )
    const output = await readFile(reply, 'utf8')
    // `open -W` reports a failure when the helper ends before it starts waiting, although the reply is complete.
    if (failed && output === '') throw failed.error
    return output
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

/**
 * Runs one helper command and resolves to its JSON reply. `note` resolves to an
 * empty string as soon as the panel is launched, because it stays open for as long as the user types.
 */
export const runHelper = async (app: string, args: string[], limits?: Parameters<Io['helper']>[1]): Promise<string> => {
  const binary = join(app, 'Contents/MacOS/OpenDeck Helper')
  await access(binary).catch(() => {
    throw Object.assign(new Error('Helper app is not built'), { code: 'ENOENT' })
  })
  if (args[0] === 'calendar') return viaOpen(app, args, limits)
  if (args[0] === 'note') return exec(OPEN, ['-n', app, '--args', ...args], limits)
  return exec(binary, args, limits)
}
