<img src="assets/brand/plugin.svg" width="72" alt="">

# OpenDeck

Glanceable keys for FIFINE and StreamDock control decks on macOS: coding agents,
usage limits, the next meeting, quick notes and timers. Everything is driven by
one config file, so you and your coding agent can change the deck without the
deck app's editor.

![A 5 by 3 deck with made-up data. Nine keys stay with the deck app, six are drawn by OpenDeck.](docs/preview.png)

OpenDeck runs as a plugin inside the official deck app. Your existing keys and
profiles stay as they are.

> [!NOTE]
> This is an early version. It was written for the FIFINE Control Deck D6 Pro
> and checked against the deck app's own Node runtime and a simulated host.
> [Status](#status) says exactly what has and has not been tried on real hardware.

## Quick start

You need macOS 13 or later, the fifine Control Deck app, Node.js 22.18 or later,
pnpm, and the Xcode command line tools for the calendar and note helper.

```sh
git clone <the URL of this repository>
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
| Plugin protocol, gestures, pages, reload, reconnect | Tests with a simulated host, and the packaged plugin on the deck app's Node 20 | In the deck app, on a physical deck |
| Drawing | By eye at 72, 144 and 256 px | Legibility on the physical key |
| Agents and usage | Real local sources, read-only | |
| Toggl Track | Tests with a fake server | A real account |
| Note panel | Opened, saved, cancelled and reopened on a Mac | Dictation into it |
| Calendar, meeting keys | Tests with a simulated helper, see [docs/meetings.md](docs/meetings.md) | Needs your permission and a real meeting |
| Staged profile | Structure compared with a profile made by the app | Importing it in the app |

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
