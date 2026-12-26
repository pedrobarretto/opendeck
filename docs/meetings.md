# Meetings and notes

## Meeting key

Shows the next meeting from macOS Calendar. A tap opens the meeting page. Joining
is a separate key there, so a tap never puts you in a call.

```json
{
  "widget": "meeting",
  "options": {
    "hoursAhead": 12,
    "soonMinutes": 5,
    "excludeCalendars": ["Birthdays"],
    "join": [{ "title": "Design review", "target": "https://example.com/room" }]
  }
}
```

macOS asks for calendar access in the name of **OpenDeck Helper**, and only after
you press **Allow** on the meeting page. If you refused, turn it on in System
Settings > Privacy & Security > Calendars. The helper is signed on your Mac, not
by a developer account, so a rebuild can make macOS ask again.

Only `https:` links and Zoom or Teams links that join a meeting are opened. A link that is not
from a known service shows its host on the Join key, and is ignored when it
appears only in the event notes.

## What the keys can do in each app

Every shortcut below is the documented macOS default. If you changed one in the
app, the key does not follow.

| App | Action | Shortcut | Works when | State readable | Source |
| --- | --- | --- | --- | --- | --- |
| Google Meet (browser) | Mic | ⌘D | The Meet tab has keyboard focus | No | [Google][meet] |
| Google Meet (browser) | Camera | ⌘E | The Meet tab has keyboard focus | No | [Google][meet] |
| Zoom | Mic | ⇧⌘A | Zoom is in front. Zoom can make some shortcuts global, off unless enabled | No | [Zoom][zoom] |
| Zoom | Camera | ⇧⌘V | Same as above | No | [Zoom][zoom] |
| Teams | Mic | ⇧⌘M | Teams is in front. No global mode documented | No, see below | [Microsoft][teams] |
| Teams | Camera | ⇧⌘O | Teams is in front. No global mode documented | No, see below | [Microsoft][teams] |
| Webex | Mic | ⇧⌘M | Webex is in front. A separate global shortcut, ⌃⌥M, exists | No | [Cisco][webex] |
| Webex | Camera | ⌃⇧V | Webex is in front. A separate global shortcut, ⌃⌥V, exists | No | [Cisco][webex] |
| Wispr Flow Notetaker | Start, or join and start | ⌥M | Anywhere, can be changed in Flow | No | [Wispr][notetaker] |

"No" means that we found no documented way for another Mac app to read it. Teams
had a local API for this. Microsoft announced its retirement for June 30, 2026
([copy of notice MC1266901][teams-api]), so OpenDeck does not use it.

What follows from this:

- Mic and Camera always say **Toggle**, never on or off.
- **Mic in use** means that some app on this Mac is recording sound. It does not
  mean that you are unmuted. The value is read about every 30 seconds, and left out
  when it is old or cannot be read. The microphone needs macOS 14.2.
- The Notetaker key starts or joins. It never claims to stop a recording.

### The guard before a shortcut

⌘D in a browser adds a bookmark, so a key is sent only after a check, and only to
the process that passed it. Otherwise nothing is sent and the key shows an alert.

- **Meet:** the element with keyboard focus must be inside a page whose address is
  a `https://meet.google.com/` room. Focus in the address bar does not pass. The
  page before you join passes too, and there the shortcut sets how you enter.
- **Zoom, Teams, Webex:** the app must be in front and must be playing or recording
  sound. This needs macOS 14.2 or later. It does not prove that you are in a call:
  a notification sound passes too, and so does another window of the same app.

This uses the Accessibility permission of the deck app.

The Notetaker key has no such guard, because its shortcut is meant to work
everywhere. If no notetaker is installed, set `"notetaker": null`. Any
[effect](widgets.md#effects) can replace the default:

```json
{ "notetaker": { "label": "Record", "effect": { "do": "hotkey", "keys": "option+m" } } }
```

## Note key

```json
{
  "widget": "note",
  "options": {
    "folder": "~/Notes",
    "file": "{date}.md",
    "heading": "## {time} {label}",
    "label": "Idea",
    "dictation": { "do": "hotkey", "keys": "control+option+space" }
  }
}
```

A tap opens a small panel with a focused text field. Save on the deck and ⌘↩ in
the panel do the same thing. Notes are only ever added to the end of the file,
with the time at which you opened the panel.

Cancel, Escape and a crash keep the text as a draft, which the next panel shows
again. If the file cannot be written, the panel stays open and says so. Each folder,
file and label has its own draft, and only one panel is open at a time.

macOS may ask for access in the name of OpenDeck Helper the first time a note goes
to Documents, Desktop or a cloud folder.

### Dictation

`dictation` is any effect. A `hotkey` goes out only while the note panel is in
front. An `open` effect has no such check.

For Wispr Flow:

- **Shortcut.** The default for hands-free is Fn + Space, or ⌃⌥Space on Macs
  without an Fn key ([Wispr][handsfree]). OpenDeck accepts `fn+space`, but whether
  Flow reacts to a synthetic Fn has not been tried. If it does not, add another
  hands-free shortcut in Flow and use that. Pressing it again stops dictation.
- **Deep link.** `{ "do": "open", "target": "wispr-flow://start-hands-free" }`
  starts it, and `wispr-flow://stop-hands-free` stops it. Both links are present
  in the installed Mac app, but the Wispr documentation does not mention them, so
  they can change without notice. The Dictate key can only start with this link.

## Not verified on real hardware yet

- Any shortcut above arriving in a live Meet, Zoom, Teams or Webex call.
- Reading the Meet address from each browser.
- Which process name Zoom, Teams and Webex use for sound. If it is not the app's
  own, the guard refuses and the key alerts.
- The Webex app identifier. Webex was not installed on the test Mac.
- The calendar prompt and real events after access is granted.
- ⌘↩ typed in the panel, and text arriving from a dictation tool.
- Whether a Wispr Flow deep link leaves the note panel in front.

[meet]: https://support.google.com/a/users/answer/9896256?hl=en
[zoom]: https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0067050
[teams]: https://support.microsoft.com/en-us/office/keyboard-shortcuts-for-microsoft-teams-2e8e2a70-e8d8-4a19-949b-4c36dd5292d2
[teams-api]: https://mc.merill.net/message/MC1266901
[webex]: https://help.webex.com/en-us/article/7wr87q/Webex-App-Keyboard-navigation-and-shortcuts
[notetaker]: https://docs.wisprflow.ai/articles/9238501024-recording-a-meeting-with-notetaker-beta
[handsfree]: https://docs.wisprflow.ai/articles/6391241694-use-flow-hands-free
