---
name: opendeck
description: Create, configure and check OpenDeck keys on a FIFINE or StreamDock control deck without the deck app's editor. Use when someone wants a key added, changed, previewed or debugged, a new widget, or a personal integration on their deck.
---

# OpenDeck keys

One config file drives every key: `~/Library/Application Support/OpenDeck/config.json`.
The running plugin reloads it by itself. Run commands from this repository as
`pnpm opendeck <command>`; add `--json` when you parse the output.

## Change a key

1. `pnpm opendeck inspect --json` shows the slots, their live state and problems.
2. `pnpm opendeck widgets` lists widget types. `pnpm opendeck widgets <type>` prints
   the options as JSON Schema. Do not guess option names.
3. Edit the config. Change only the slot you were asked about.
4. `pnpm opendeck validate` must exit 0.
5. `pnpm opendeck preview --out <file outside the repository>.png`, then look at the
   image. Add `--open <slot>` to see its detail page. Text must be readable and
   not cut.
6. `pnpm opendeck reload` tells the running plugin.

A slot that is not on the deck yet must be placed once: in the deck app, drag the
`Slot` action onto a key and choose the slot. Or run `pnpm opendeck profile --from <id>`
to stage a copy of a profile with the slots of the config's `deck` in place.
Never edit the deck app's own files and never restart the deck app; ask the person.

## Pick the smallest thing that works

- A fixed shortcut or link: `shortcut` with `tap`, `hold` or `double`.
- A number from an HTTPS JSON endpoint: `metric`.
- Anything personal: an `external` program outside this repository. The contract is
  in [docs/widgets.md](../../../docs/widgets.md), an example in
  [examples/external-widget.mjs](../../../examples/external-widget.mjs).
- A built-in widget only when many people could use it.

## Rules

- This repository is public. No real names, accounts, URLs, titles, profiles or
  home paths in code, tests, examples, commits or screenshots. Real previews go
  outside the checkout. Use `--demo` for pictures you want to publish.
- Tokens go to the Keychain. Ask the person to run `pnpm opendeck secret set <name>`
  themselves; never ask for the token in chat and never read it back.
- `preview`, `inspect` and `dev` do not perform actions. Do not use
  `dev --allow-actions` unless the person asked: it starts real timers and sends
  real shortcuts.
- Unknown is not zero. If a source has no answer, show that.

## When something is wrong

- `pnpm opendeck doctor` checks the deck app, the build, the helper, the private
  folder and the config.
- "Check config" on a key: run `validate`. "Old" on a key: the last load failed;
  `inspect` shows the state. "No access": a macOS permission is missing.
- The log is `~/Library/Application Support/OpenDeck/logs/opendeck.log`.

## Before you finish a code change

`pnpm check` runs types, tests, build and the privacy check. Also run
`pnpm opendeck preview --demo --out <file>` and look at it.
