import { homedir } from 'node:os'
import { join } from 'node:path'

/** `OPENDECK_HOME` redirects everything private to another folder, for tests and staging. */
export const home = () => process.env.OPENDECK_HOME ?? join(homedir(), 'Library/Application Support/OpenDeck')

export const paths = () => ({
  home: home(),
  config: join(home(), 'config.json'),
  data: join(home(), 'data'),
  logs: join(home(), 'logs'),
})

/** `~/` is allowed in config values so shared configs never need an absolute home path. */
export const expandHome = (path: string) => (path.startsWith('~/') ? join(homedir(), path.slice(2)) : path)
