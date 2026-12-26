import type { Effect, Io } from './contracts.ts'
import { hotkeyScript, parseHotkey } from './hotkey.ts'
import { isExecError } from './io.ts'
import { expandHome } from './paths.ts'

/** Runs the effects that reach outside the deck. */
export const createPerform = (io: Pick<Io, 'exec'>) => async (effect: Extract<Effect, { do: 'open' | 'hotkey' }>) => {
  if (effect.do === 'open') {
    // `--` keeps a target that begins with a dash from being read as an option.
    await io.exec('/usr/bin/open', ['--', expandHome(effect.target)])
    return
  }
  const hotkey = parseHotkey(effect.keys)
  if (!hotkey) throw new Error('Unknown shortcut')
  try {
    await io.exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', hotkeyScript(hotkey, effect.app)])
  } catch (error) {
    const reason = isExecError(error) ? error.stderr : ''
    if (reason.includes('accessibility-denied')) {
      throw new Error('Allow the deck app in System Settings > Privacy & Security > Accessibility')
    }
    if (reason.includes('app-not')) throw new Error('The target app is not running or could not come to the front, so nothing was sent')
    throw error
  }
}
