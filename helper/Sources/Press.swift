import AppKit
import ApplicationServices

/// `press [--check] --meet <key> --call <bundle id>=<key> ...` where a key is `<key code>:<flags>`.
///
/// Sends the key only to a front window that is confirmed to be a meeting, and only to that
/// process. This runs as a child of the deck app, so it uses the Accessibility permission the
/// deck app already has.

private struct Key {
  let code: CGKeyCode
  let flags: CGEventFlags

  init?(_ text: Substring) {
    let parts = text.split(separator: ":")
    guard parts.count == 2, let code = UInt16(parts[0]), let flags = UInt64(parts[1]) else { return nil }
    self.code = code
    self.flags = CGEventFlags(rawValue: flags)
  }
}

private func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
  var value: CFTypeRef?
  return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}

private func elementAttribute(_ element: AXUIElement, _ name: String) -> AXUIElement? {
  guard let value = attribute(element, name), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
  return unsafeDowncast(value, to: AXUIElement.self)
}

/// The address of the page that has keyboard focus. `nil` when focus is elsewhere, for example
/// in the address bar, where Command+D would add a bookmark.
private func focusedPage(pid: pid_t) -> URL? {
  let app = AXUIElementCreateApplication(pid)
  AXUIElementSetMessagingTimeout(app, 1)
  var next = elementAttribute(app, kAXFocusedUIElementAttribute)
  var page: URL?
  for _ in 0..<200 {
    guard let element = next else { break }
    // The outermost web area is the tab itself; inner ones are frames.
    if attribute(element, kAXRoleAttribute) as? String == "AXWebArea" { page = attribute(element, kAXURLAttribute) as? URL }
    next = elementAttribute(element, kAXParentAttribute)
  }
  return page
}

private func isMeetRoom(_ url: URL) -> Bool {
  url.scheme == "https" && url.host == "meet.google.com"
    && url.path.range(of: "^/[a-z]{3}-[a-z]{4}-[a-z]{3}$", options: .regularExpression) != nil
}

private func meetHasFocus(pid: pid_t) -> Bool {
  // Chromium builds its accessibility tree only after the first question.
  _ = attribute(AXUIElementCreateApplication(pid), kAXRoleAttribute)
  for _ in 0..<10 {
    if let page = focusedPage(pid: pid) { return isMeetRoom(page) }
    usleep(100_000)
  }
  return false
}

func runPress() -> Never {
  guard AXIsProcessTrusted() else { fail("accessibility-denied") }
  guard let front = NSWorkspace.shared.frontmostApplication, let app = front.bundleIdentifier else { fail("not-a-meeting") }

  let calls = zip(arguments, arguments.dropFirst()).filter { $0.0 == "--call" }.map { $0.1.split(separator: "=") }
  let key: Key?
  if let call = calls.first(where: { $0.count == 2 && $0[0] == app }) {
    guard let inCall = usesAudio(app: app) else { fail("cannot-confirm") }
    guard inCall else { fail("not-a-meeting") }
    key = Key(call[1])
  } else {
    guard meetHasFocus(pid: front.processIdentifier) else { fail("not-a-meeting") }
    key = value(of: "--meet").flatMap { Key(Substring($0)) }
  }

  guard let key else { fail("bad-key") }
  if arguments.contains("--check") { reply(["sent": false, "confirmed": true]) }
  let events = [true, false].compactMap { CGEvent(keyboardEventSource: nil, virtualKey: key.code, keyDown: $0) }
  guard events.count == 2 else { fail("cannot-send") }
  for event in events {
    event.flags = key.flags
    // Addressed to the confirmed process, so a window that comes forward now cannot receive it.
    event.postToPid(front.processIdentifier)
    usleep(20_000)
  }
  reply(["sent": true])
}
