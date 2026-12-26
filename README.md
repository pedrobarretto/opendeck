<p align="center">
  <img src="assets/brand/plugin.svg" width="112" height="112" alt="">
</p>

<h1 align="center">OpenDeck</h1>

<p align="center">A CLI for AI agents to configure FIFINE and StreamDock control decks on macOS.</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#commands">CLI commands</a> ·
  <a href=".agents/skills/opendeck/SKILL.md">Agent skill</a> ·
  <a href="examples/config.json">Example config</a>
</p>

<p align="center">
  <img src="docs/deck.webp" width="840" alt="A 5×3 deck with nine shortcut keys and six live widgets for a meeting, coding agents, usage limits, notes, visitor counts and a timer.">
</p>

After setup, open this repo in Codex or Claude Code and describe what you
want a key to do.

> Make my project key open the README when I tap it and the issue tracker
> when I hold it. Leave the other keys alone.

Your agent edits [one JSON file](examples/config.json) and uses the CLI to
inspect your OpenDeck keys, validate changes and preview the layout. The plugin
runs inside the official deck app and picks up changes to existing OpenDeck
keys automatically.

You can also add [live widgets](docs/widgets.md) alongside your shortcuts.
The [demo layout](docs/preview.png) shows coding agents, usage limits, a
meeting countdown, quick notes, visitor counts and a timer.

> [!NOTE]
> This is an early version. It was written for the FIFINE Control Deck D6 Pro
> and runs in its deck app 2.10 with a deck connected.
> [Status](#status) says exactly what has and has not been tried on real hardware.

## Quick start

You need macOS 13 or later, the fifine Control Deck app, Node.js 22.18 or later,
pnpm, and the Xcode command line tools for the calendar and note helper.

```sh
git clone https://github.com/pedrobarretto/opendeck.git
cd opendeck
pnpm install
pnpm opendeck preview --demo      # draws deck-preview.png with made-up data

pnpm opendeck init                # creates your private config
pnpm opendeck preview             # your own slots, read-only
pnpm build
pnpm opendeck install             # copies the plugin, keeps a backup of an older one
```

Quit and reopen the deck app when it suits you. Then drag **OpenDeck > Slot** onto
a key and choose a slot. `pnpm opendeck uninstall` removes the plugin and keeps
your config.

To try a whole layout without touching your current profile, add a `deck` to the
config (see [examples/config.json](examples/config.json)) and stage a copy:

```sh
pnpm opendeck profile                 # list profiles
pnpm opendeck profile --from <id>     # copy one, with your slots in place
```

The copy goes to OpenDeck's private folder. Import it in the deck app. The
original is never written to.

## How keys work

- **Tap, hold, double tap.** Each slot can set all three. A hold can keep the
  shortcut that was on the key before.
- **Pages.** A tap on many keys opens details on the OpenDeck keys only. The last
  one is Back, and an idle page closes by itself. Native keys never change.
- **Honest states.** Loading, old data, nothing to show, no access, not set up and
  failed look different by shape and word, not just by colour. Unknown is never
  drawn as zero.

[docs/widgets.md](docs/widgets.md) lists the widgets and effects, and shows how to
write your own in any language.

## Commands

| Command | |
| --- | --- |
| `opendeck inspect` | Slots with their live state, and the deck app |
| `opendeck widgets [type]` | Widget types, options as JSON Schema |
| `opendeck preview [--open <slot>]` | The 5×3 deck as a PNG |
| `opendeck validate` | Checks the config |
| `opendeck dev` | A pretend deck that redraws on every config change |
| `opendeck reload` | Makes the running plugin read the config again |
| `opendeck secret set <name>` | Puts a token into the Keychain |
| `opendeck doctor` | Checks everything OpenDeck needs |

`preview`, `inspect` and `dev` never start timers, open links or send shortcuts.

Coding agents find the same workflow in
[.agents/skills/opendeck](.agents/skills/opendeck/SKILL.md), which Codex and Claude
Code both load.

## Your data

- Config, history, notes and logs live in `~/Library/Application Support/OpenDeck`,
  readable only by you. Nothing is stored in the checkout.
- Tokens live in the macOS Keychain.
- OpenDeck has no server and no telemetry. It talks to the services you configure
  and to nothing else.
- Agent and usage widgets only read. They cannot approve, send or open anything.

## Status

| Area | Checked | Not checked yet |
| --- | --- | --- |
| Plugin protocol, gestures, pages, reload, reconnect | Tests with a simulated host. In the deck app: loading, drawing, restarting | Presses on a physical deck |
| Drawing | By eye at 72, 144 and 256 px | Legibility on the physical key |
| Agents and usage | Real local sources, read-only | |
| Toggl Track | Tests with a fake server | A real account |
| Note panel | Opened, saved, cancelled and reopened on a Mac | Dictation into it |
| Calendar, meeting keys | Tests with a simulated helper, see [docs/meetings.md](docs/meetings.md) | Needs your permission and a real meeting |
| Staged profile | Shown and used by the deck app after a copy into its profiles | The app's own import dialog |

Known limits: macOS only, Latin script only, one deck layout (5×3) in previews, and
the deck app has to be restarted after the plugin itself changes.

## Development

```sh
pnpm check     # types, tests, build and a check for private data
```

Please read [AGENTS.md](AGENTS.md) first: this repository only ever contains
made-up data.

## License

[MIT](LICENSE). Bundled components are listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

OpenDeck is an independent project. It is not affiliated with FIFINE, MiraBox or
any other company named here, nor with the other open source project called
OpenDeck.
