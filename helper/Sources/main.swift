import Foundation

// Files written here can hold private text.
umask(0o077)

let command = CommandLine.arguments.dropFirst().first ?? ""
let arguments = Array(CommandLine.arguments.dropFirst(2))

func value(of flag: String) -> String? {
  guard let index = arguments.firstIndex(of: flag), index + 1 < arguments.count else { return nil }
  return arguments[index + 1]
}

/// Prints the one JSON reply of a command and ends the process.
func reply(_ object: [String: Any]) -> Never {
  if let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]) {
    FileHandle.standardOutput.write(data)
  }
  exit(0)
}

func fail(_ reason: String) -> Never { reply(["error": reason]) }

// The caller can only stop `open`, not this process, so every short command ends itself.
if command != "note" { alarm(arguments.contains("--request") ? 110 : 20) }

switch command {
case "version": reply(["version": 1])
case "calendar": runCalendar()
case "devices": runDevices()
case "press": runPress()
case "append": runAppend()
case "note": MainActor.assumeIsolated { runNote() }
default: fail("unknown-command")
}
