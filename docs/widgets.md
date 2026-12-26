# Widgets

Every OpenDeck key is the same `Slot` action. A slot names a widget, its options
and, if you want, what tap, hold and double do.

```json
{
  "widget": "ai-agents",
  "options": { "hideTitles": true },
  "label": "Agents",
  "icon": "agents",
  "tap": { "do": "page" },
  "hold": { "do": "open", "target": "https://example.com" }
}
```

`opendeck widgets` lists the types. `opendeck widgets <type>` prints the options
as JSON Schema.

| Widget | Shows | Needs |
| --- | --- | --- |
| `ai-agents` | Agents working, requests waiting for you, time per session | T3 Code on this Mac |
| `ai-quota` | Codex or Claude Code limits and resets, per account | [OpenUsage](https://github.com/fallencolors/openusage) |
| `meeting` | Next meeting, countdown, meeting keys | Calendar access for OpenDeck Helper |
| `note` | Quick note into a Markdown file | Nothing |
| `stopwatch` | Local clock with day, week and month totals, CSV export | Nothing |
| `toggl` | Toggl Track timer, favorites, totals. Asks once in 10 minutes, because Toggl allows 30 requests an hour | `opendeck secret set toggl` |
| `metric` | One number from an HTTPS JSON endpoint, with history | A URL |
| `shortcut` | A fixed key | Nothing |
| `external` | Whatever your own program prints | A program |

## Effects

| Effect | Does |
| --- | --- |
| `{ "do": "none" }` | Nothing. Use it to switch a default off |
| `{ "do": "open", "target": "…" }` | Opens a URL, an app (`/Applications/Example.app`) or a file (`~/…` works) |
| `{ "do": "hotkey", "keys": "option+m" }` | Sends a shortcut. Add `"app": "com.example.app"` to send it only when that app is in front |
| `{ "do": "page" }` | Opens the widget's detail page on the OpenDeck keys |
| `{ "do": "slots", "slots": ["a", "b"] }` | Shows other slots of the config on the OpenDeck keys |
| `{ "do": "back" }` | Leaves the page |
| `{ "do": "refresh" }` | Loads again now |
| `{ "do": "run", "action": "…" }` | Runs one of the widget's actions, with an optional `"input"` |

A key with a `double` waits a moment before a tap fires. Other keys react at once.

## Your own widget, in any language

Personal integrations belong outside this repository. Put a program anywhere and
point an `external` slot at it:

```json
{ "widget": "external", "options": { "command": ["~/deck/queue.sh"], "everySeconds": 60, "label": "Queue" } }
```

It is run as `queue.sh view`, without a shell, and prints one JSON reply:

```json
{
  "view": { "label": "Queue", "value": "12", "detail": "3 failed", "icon": "list", "tone": "warn" },
  "page": [
    { "view": { "label": "Retry", "icon": "play" }, "tap": { "do": "run", "action": "send", "input": "retry" } }
  ]
}
```

The effect `{ "do": "run", "action": "send", "input": "retry" }` runs `queue.sh action retry`
and then loads the view again.

`view` fields, all optional:

| Field | Meaning |
| --- | --- |
| `value` | The one thing to read. Six characters or fewer look best |
| `label`, `detail` | Name above, one line below |
| `icon`, `tone` | See `opendeck widgets external` for the names |
| `progress` | 0 to 1. Leave it out when unknown |
| `spark` | Numbers, oldest first, `null` for a gap |
| `badge`, `live` | Corner mark, something is running |
| `notice` | `denied`, `unconfigured`, `error`, `empty` or `stale`, when there is no fresh value |

Rules that keep keys honest:

- Exit with an error when you have no answer. The key keeps the last value and
  marks it as old. Never print `0` for "unknown".
- Say `denied` when permission is missing and `unconfigured` when setup is.
- Do not print secrets. Replies are drawn, not logged, but your program's own
  output files are your responsibility.

[examples/external-widget.mjs](../examples/external-widget.mjs) is a complete one.

## Adding a built-in widget

Only for integrations that many people can use. A widget is one `defineWidget`
call with a Zod schema, a `load` that returns a `Reading` or throws, and a pure
`view`. See [src/core/contracts.ts](../src/core/contracts.ts), then add it to
[src/widgets/index.ts](../src/widgets/index.ts). The runtime does the polling,
sharing between keys, retry waits and turning a failed load into `stale`.
