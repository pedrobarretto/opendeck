import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { ensurePrivateDir, readConfig, watchConfig } from '../core/config-file.ts'
import { configJsonSchema, type Config } from '../core/config.ts'
import type { Gesture } from '../core/contracts.ts'
import { HELPER_APP, PLUGIN_FOLDER } from '../core/ids.ts'
import { createIo, readSecret, secretDeleteArgs, secretPromptArgs } from '../core/io.ts'
import { paths } from '../core/paths.ts'
import { createPerform } from '../core/perform.ts'
import { initRenderer, renderDeck } from '../render/index.ts'
import { createDemo } from '../sim/demo.ts'
import { createSimDeck } from '../sim/deck.ts'
import { externalReplyJsonSchema } from '../widgets/external.ts'
import { registry } from '../widgets/index.ts'
import { deckApp, deckAppRunning, deckAppVersion, listProfiles } from './deck-app.ts'
import { checkPngTarget, writePng } from './files.ts'
import { installPlugin, uninstallPlugin } from './install.ts'
import { stageProfile } from './profile.ts'

const root = fileURLToPath(new URL('../..', import.meta.url))
const built = join(root, 'dist', PLUGIN_FOLDER)

const help = `opendeck <command>

Look
  inspect                 Config, slots with their live state, and the deck app (read-only)
  widgets [type]          Widget types, or the options of one as JSON Schema
  preview                 Draw the 5x3 deck to a PNG. --demo uses made-up data
                          [--open <slot>] [--out deck.png] [--size 144]
  validate                Check the config. Exits 1 on any problem
  doctor                  Check everything OpenDeck depends on

Change
  init                    Create a starter config (never overwrites one)
  dev                     Pretend deck in the terminal, redraws on every config change
                          Actions are only printed unless --allow-actions
  reload                  Check the config and make the running plugin read it again
  secret set|check|delete <name>    Keep a token in the macOS Keychain

Install
  install                 Copy the built plugin into the deck app. Backs up an older one
  uninstall               Remove it again. Your config and data stay
  profile                 List deck app profiles
  profile --from <id>     Stage a copy of a profile with your slots placed. The original is not touched

Options: --config <file>  --json  --plugins-dir <dir>  --out <path>
`

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    config: { type: 'string' },
    json: { type: 'boolean', default: false },
    demo: { type: 'boolean', default: false },
    open: { type: 'string' },
    out: { type: 'string' },
    size: { type: 'string', default: '144' },
    from: { type: 'string' },
    name: { type: 'string', default: 'OpenDeck' },
    'plugins-dir': { type: 'string', default: deckApp.plugins },
    'allow-actions': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
})
const configFile = values.config ? resolve(values.config) : paths().config

const print = (text: string) => {
  process.stdout.write(`${text}\n`)
}
const output = (data: unknown, text: () => string) => print(values.json ? JSON.stringify(data, null, 2) : text())
const fail = (message: string) => {
  process.stderr.write(`${message}\n`)
  process.exitCode = 1
}
const io = () => createIo({ helperApp: join(built, 'plugin', HELPER_APP) })

/** Structure plus every widget's own options. */
const check = () => {
  const parsed = readConfig(configFile)
  if (!parsed.ok) return parsed
  const problems = [...parsed.problems]
  for (const [id, item] of Object.entries(parsed.config.slots)) {
    if (!item.ok) continue
    const widget = registry.find((candidate) => candidate.type === item.slot.widget)
    if (!widget) {
      problems.push(`slots.${id}.widget: unknown widget "${item.slot.widget}"`)
      continue
    }
    const created = widget.create(item.slot.options, io())
    if (!created.ok) problems.push(...created.problems.map((problem) => `slots.${id}.${problem}`))
    for (const gesture of ['tap', 'hold', 'double'] as const) {
      const effect = item.slot[gesture]
      if (effect?.do === 'run' && !widget.actions.includes(effect.action)) problems.push(`slots.${id}.${gesture}: ${widget.type} has no action "${effect.action}"`)
      if (effect?.do === 'page' && !widget.hasPage) problems.push(`slots.${id}.${gesture}: ${widget.type} has no page`)
    }
  }
  return { ...parsed, problems }
}

const loadedConfig = (): Config | undefined => {
  const checked = check()
  for (const problem of checked.problems) fail(problem)
  return checked.ok ? checked.config : undefined
}

const starter = {
  version: 1,
  slots: {
    note: { widget: 'note' },
    agents: { widget: 'ai-agents' },
    quota: { widget: 'ai-quota', options: { provider: 'claude' } },
    clock: { widget: 'stopwatch', options: { clock: 'work', label: 'Work' } },
    meeting: { widget: 'meeting' },
  },
}

const commands: Record<string, () => void | Promise<void>> = {
  init: () => {
    if (existsSync(configFile)) return fail('A config already exists. Nothing was changed.')
    if (!values.config) ensurePrivateDir(paths().home)
    mkdirSync(dirname(configFile), { recursive: true })
    const schemaFile = join(dirname(configFile), 'config.schema.json')
    if (!existsSync(schemaFile)) writeFileSync(schemaFile, JSON.stringify(configJsonSchema(), null, 2), { mode: 0o600, flag: 'wx' })
    writeFileSync(configFile, `${JSON.stringify({ $schema: './config.schema.json', ...starter }, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
    print(`Created ${configFile}`)
  },

  validate: () => {
    const { problems } = check()
    if (problems.length) process.exitCode = 1
    output({ ok: problems.length === 0, problems }, () => (problems.length ? problems.join('\n') : 'Config is valid.'))
  },

  widgets: () => {
    const type = positionals[1]
    if (type === undefined) {
      const list = registry.map(({ type, summary, actions, hasPage, gestures }) => ({ type, summary, actions, hasPage, gestures }))
      output(list, () => list.map((item) => `${item.type.padEnd(12)} ${item.summary}${item.actions.length ? `\n${' '.repeat(13)}actions: ${item.actions.join(', ')}` : ''}`).join('\n'))
      return
    }
    const widget = registry.find((candidate) => candidate.type === type)
    if (!widget) return fail(`Unknown widget "${type}"`)
    print(JSON.stringify(type === 'external' ? { options: widget.jsonSchema(), reply: externalReplyJsonSchema() } : widget.jsonSchema(), null, 2))
  },

  inspect: async () => {
    const parsed = check()
    const deck = parsed.ok ? createSimDeck({ config: parsed.config, registry, io: io() }) : undefined
    await deck?.settle()
    const slots = deck?.runtime.slots().map((slot) =>
      'instance' in slot
        ? { id: slot.id, state: slot.instance.condition(), view: slot.instance.view(Date.now()) }
        : { id: slot.id, state: 'invalid', problem: slot.problem },
    )
    const data = {
      config: { file: configFile, exists: existsSync(configFile), problems: parsed.problems },
      slots: slots ?? [],
      deckApp: { version: await deckAppVersion(), running: await deckAppRunning(), pluginInstalled: existsSync(join(values['plugins-dir'], PLUGIN_FOLDER)) },
    }
    output(data, () =>
      [
        `Config    ${data.config.file}${data.config.exists ? '' : ' (missing)'}`,
        `Deck app  ${data.deckApp.version ?? 'not installed'}${data.deckApp.running ? ', running' : ''}, plugin ${data.deckApp.pluginInstalled ? 'installed' : 'not installed'}`,
        ...data.config.problems.map((problem) => `Problem   ${problem}`),
        ...data.slots.map((slot) => `${slot.id.padEnd(9)} ${slot.state.padEnd(12)} ${'view' in slot ? [slot.view?.value, slot.view?.detail].filter(Boolean).join(' · ') : slot.problem}`),
      ].join('\n'),
    )
    process.exit()
  },

  preview: async () => {
    await initRenderer()
    const out = resolve(values.out ?? 'deck-preview.png')
    checkPngTarget(out)
    const demo = values.demo ? await createDemo() : undefined
    const config = demo?.config ?? loadedConfig()
    if (!config) return
    const deck = createSimDeck({ config, registry, io: demo?.io ?? io(), report: (message) => process.stderr.write(`${message}\n`) })
    await deck.settle()
    if (values.open !== undefined) {
      const index = deck.indexOf(values.open)
      if (index < 0) return fail(`Slot "${values.open}" is not on the deck`)
      deck.runtime.openPage(values.open)
    }
    writePng(out, renderDeck(deck.keys(), { size: Number(values.size) }))
    print(out)
    demo?.dispose()
    process.exit()
  },

  dev: async () => {
    await initRenderer()
    const config = loadedConfig()
    if (!config) return
    const out = resolve(values.out ?? join(paths().home, 'dev-preview.png'))
    mkdirSync(dirname(out), { recursive: true, mode: 0o700 })
    checkPngTarget(out)
    const live = io()
    let timer: NodeJS.Timeout | undefined
    const deck = createSimDeck({
      config,
      registry,
      io: live,
      report: print,
      ...(values['allow-actions'] && { perform: createPerform(live) }),
      onChange: () => {
        clearTimeout(timer)
        timer = setTimeout(() => writePng(out, renderDeck(deck.keys())), 50)
      },
    })
    setInterval(deck.runtime.tick, 1000)
    watchConfig(configFile, () => {
      const next = loadedConfig()
      if (!next) return print('Config is broken. Keeping the last good one.')
      deck.setConfig(next)
      print('Config reloaded.')
    })
    print(`Preview: ${out}\nCommands: tap <slot|1-15>, hold <…>, double <…>, quit${values['allow-actions'] ? '' : '\nActions are only printed.'}`)
    for await (const line of createInterface({ input: process.stdin })) {
      const [name = '', where = ''] = line.trim().split(/\s+/)
      if (name === 'quit') break
      const gesture = (['tap', 'hold', 'double'] satisfies Gesture[]).find((candidate) => candidate === name)
      const index = /^\d+$/.test(where) ? Number(where) - 1 : deck.indexOf(where)
      if (!gesture || index < 0 || index > 14) print('Try: tap agents')
      else await deck.press(index, gesture)
    }
    process.exit()
  },

  reload: async () => {
    if (!loadedConfig()) return
    if (process.exitCode) return
    // The plugin watches the file, so a new timestamp is enough.
    const now = new Date()
    if (existsSync(configFile)) utimesSync(configFile, now, now)
    print((await deckAppRunning()) ? 'Config is valid. The running plugin reads it again now.' : 'Config is valid. The deck app is not running.')
    print('Changed plugin code? Run `pnpm build`, `opendeck install`, then restart the deck app yourself.')
  },

  install: async () => {
    const { target, backup } = installPlugin({ built, pluginsDir: resolve(values['plugins-dir']) })
    print(`Installed ${target}`)
    if (backup) print(`The previous version is in ${backup}`)
    if (await deckAppRunning()) print('Quit and reopen the deck app when it suits you. OpenDeck never restarts it for you.')
    print('Then drag the Slot action onto a key and pick a slot. Undo with `opendeck uninstall`.')
  },

  uninstall: () => {
    const removed = uninstallPlugin({ pluginsDir: resolve(values['plugins-dir']) })
    print(removed ? `Removed ${removed.target}\nBackup: ${removed.backup}\nYour config and data were kept.` : 'OpenDeck is not installed there.')
  },

  profile: () => {
    const profiles = listProfiles()
    if (values.from === undefined) {
      output(profiles, () => profiles.map((item) => `${item.id}  ${item.device.padEnd(7)} ${String(item.keys).padStart(2)} keys  ${item.name}`).join('\n') || 'No profiles found.')
      return
    }
    const source = profiles.find((item) => item.id === values.from)
    if (!source) return fail(`No profile "${values.from}". Run \`opendeck profile\` to list them.`)
    const config = loadedConfig()
    if (!config) return
    if (!values.out) ensurePrivateDir(paths().home)
    const staged = stageProfile({ source: source.dir, outDir: resolve(values.out ?? join(paths().home, 'staging')), config, name: values.name })
    output(staged, () => `Staged ${staged.dir}\n${staged.placed.length} slots placed, ${staged.kept} keys kept as they were. The original profile was not touched.`)
  },

  secret: async () => {
    const [, verb, name] = positionals
    if (!name || !/^[\w.-]+$/.test(name)) return fail('Usage: opendeck secret set|check|delete <name>')
    if (verb === 'check') return print((await readSecret(name)) === undefined ? 'Not set.' : 'Set.')
    const args = verb === 'set' ? secretPromptArgs(name) : verb === 'delete' ? secretDeleteArgs(name) : undefined
    if (!args) return fail('Usage: opendeck secret set|check|delete <name>')
    process.exitCode = spawnSync('/usr/bin/security', args, { stdio: 'inherit' }).status ?? 1
  },

  doctor: async () => {
    const version = await deckAppVersion()
    const mode = existsSync(paths().home) ? statSync(paths().home).mode & 0o777 : undefined
    const node = existsSync(deckApp.node) ? (await io().exec(deckApp.node, ['--version'])).trim() : undefined
    const problems = check().problems
    const checks = [
      { name: 'Deck app', ok: version !== undefined, detail: version ?? 'fifine Control Deck is not in /Applications' },
      { name: 'Deck app Node', ok: node?.startsWith('v20.') ?? false, detail: node ?? 'not found' },
      { name: 'Plugin built', ok: existsSync(built), detail: existsSync(built) ? 'dist' : 'run `pnpm build`' },
      { name: 'Plugin installed', ok: existsSync(join(values['plugins-dir'], PLUGIN_FOLDER)), detail: existsSync(join(values['plugins-dir'], PLUGIN_FOLDER)) ? 'in the deck app' : 'run `opendeck install` when you are ready' },
      { name: 'Native helper', ok: existsSync(join(built, 'plugin', HELPER_APP)), detail: 'needed for calendar and the note panel' },
      { name: 'Private folder', ok: mode === 0o700, detail: mode === undefined ? 'run `opendeck init`' : `mode ${mode.toString(8)}` },
      { name: 'Config', ok: problems.length === 0, detail: problems[0] ?? 'valid' },
    ]
    if (checks.some((item) => !item.ok)) process.exitCode = 1
    output(checks, () => checks.map((item) => `${item.ok ? 'ok  ' : 'FIX '} ${item.name.padEnd(17)} ${item.detail}`).join('\n'))
  },
}

const name = positionals[0] ?? ''
const command = Object.hasOwn(commands, name) ? commands[name] : undefined
if (values.help || !command) {
  print(help)
  if (!values.help) process.exitCode = positionals.length ? 1 : 0
} else {
  try {
    await command()
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error))
  }
}
