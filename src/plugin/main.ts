import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readConfig, watchConfig } from '../core/config-file.ts'
import { emptyConfig, type ParsedConfig } from '../core/config.ts'
import { connectHost, parseArgs, type HostLink } from '../core/host.ts'
import { createIo } from '../core/io.ts'
import { createLog } from '../core/log.ts'
import { paths } from '../core/paths.ts'
import { createPerform } from '../core/perform.ts'
import { createRuntime } from '../core/runtime.ts'
import { initRenderer, renderKey } from '../render/index.ts'
import { registry } from '../widgets/index.ts'

const { config: configFile, logs } = paths()
const log = createLog(logs)

process.on('uncaughtException', (error) => log(`uncaught: ${error.stack ?? error.message}`))
process.on('unhandledRejection', (reason) => log(`unhandled: ${reason instanceof Error ? reason.stack : 'unknown'}`))

/** macOS hands an orphan to another parent. */
const startedBy = process.ppid

const args = parseArgs(process.argv.slice(2))
if (!args.success) {
  console.error('OpenDeck is started by the deck app. For a local run use `opendeck dev`.')
  process.exit(2)
}

const usable = (parsed: ParsedConfig) => {
  for (const problem of parsed.problems) log(problem)
  return parsed.ok ? parsed.config : undefined
}

const here = dirname(fileURLToPath(import.meta.url))
await initRenderer({ assetsDir: join(here, 'assets') })

const io = createIo({ helperApp: join(here, 'OpenDeck Helper.app') })
let link: HostLink | undefined
const runtime = createRuntime({
  registry,
  io,
  send: (command) => link?.send(command),
  render: renderKey,
  perform: createPerform(io),
  log,
  config: usable(readConfig(configFile)) ?? emptyConfig,
})

// A broken edit keeps the last good config on the keys.
const stopWatching = watchConfig(configFile, (parsed) => {
  const next = usable(parsed)
  if (next) runtime.setConfig(next)
})
const ticker = setInterval(runtime.tick, 1000)

const quit = () => {
  clearInterval(ticker)
  stopWatching()
  link?.close()
  process.exit(0)
}
process.on('SIGTERM', quit)

link = connectHost({
  port: args.data.port,
  uuid: args.data.pluginUUID,
  registerEvent: args.data.registerEvent,
  onOpen: () => {
    log('connected')
    runtime.repaint()
  },
  onMessage: runtime.handle,
  onDrop: runtime.forgetKeys,
  onGone: quit,
  hostRuns: () => process.ppid === startedBy,
  log,
})
