import AppKit

/// Adds one entry to the end of a Markdown file, or leaves the file as it was.
private func append(_ text: String, heading: String, into path: String) -> Bool {
  let folder = URL(fileURLWithPath: path).deletingLastPathComponent()
  try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
  let file = open(path, O_RDWR | O_CREAT | O_APPEND | O_CLOEXEC, 0o600)
  guard file >= 0 else { return false }
  defer { close(file) }

  let size = lseek(file, 0, SEEK_END)
  var tail = [UInt8](repeating: 0, count: Int(min(2, max(0, size))))
  guard size >= 0, pread(file, &tail, tail.count, size - off_t(tail.count)) == tail.count else { return false }
  // One blank line between entries, whatever the file ends with.
  let newline = UInt8(ascii: "\n")
  let gap = tail.isEmpty || tail == [newline, newline] ? "" : tail.last == newline ? "\n" : "\n\n"
  let body = text.replacingOccurrences(of: "\r\n", with: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
  let entry = Array((gap + (heading.isEmpty ? "" : heading + "\n\n") + body + "\n").utf8)

  let written = write(file, entry, entry.count)
  if written == entry.count, fsync(file) == 0 { return true }
  // Take back half an entry, unless another program has added to the file since.
  if written > 0, lseek(file, 0, SEEK_END) == size + off_t(written) { ftruncate(file, size) }
  return false
}

private func removeDraft(_ draft: URL) {
  guard FileManager.default.fileExists(atPath: draft.path) else { return }
  // An empty draft counts as none.
  do { try FileManager.default.removeItem(at: draft) } catch { try? Data().write(to: draft) }
}

/// A missing draft is a new note. `nil` means that there is one but it cannot be read, so nothing may replace it.
private func readDraft(_ draft: URL) -> String? {
  guard FileManager.default.fileExists(atPath: draft.path) else { return "" }
  return try? String(contentsOf: draft, encoding: .utf8)
}

/// `append --draft <file> --heading <text> --into <file>` saves a draft without a window.
func runAppend() -> Never {
  guard let draft = value(of: "--draft").map(URL.init(fileURLWithPath:)), let into = value(of: "--into"),
    let text = readDraft(draft), !text.isEmpty
  else { fail("no-draft") }
  guard append(text, heading: value(of: "--heading") ?? "", into: into) else { fail("not-saved") }
  removeDraft(draft)
  reply(["saved": true])
}

/// `note --draft <file> --title <text> --heading <text> --into <file>`
///
/// A small panel over one draft file. Next to the draft it uses:
///   panel.lock     held while a panel is open, so there is only ever one
///   panel          the path of the open draft, renewed every second
///   request-<id>   one word from the deck: save, cancel or focus
///   answer-<id>    the result: done, empty or failed
@MainActor
private final class NotePanel: NSObject, NSApplicationDelegate, NSTextViewDelegate, NSWindowDelegate {
  private let draft: URL
  private let original: String
  private let heading: String
  private let into: String
  private let panel = NSPanel(
    contentRect: NSRect(x: 0, y: 0, width: 460, height: 240), styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
  private let text = NSTextView(frame: NSRect(x: 0, y: 0, width: 460, height: 190))
  private let status = NSTextField(labelWithString: "")
  private var ticks = 0
  private var activity: NSObjectProtocol?
  private var folder: URL { draft.deletingLastPathComponent() }
  private var state: URL { folder.appendingPathComponent("panel") }

  init(draft: URL, original: String, title: String, heading: String, into: String) {
    self.draft = draft
    self.original = original
    self.heading = heading
    self.into = into
    super.init()
    panel.title = title
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    // Requests meant for an earlier panel.
    for file in waiting() + named("answer-") { try? FileManager.default.removeItem(at: file) }
    build()
    text.string = original
    panel.center()
    panel.makeKeyAndOrderFront(nil)
    panel.makeFirstResponder(text)
    NSApp.activate(ignoringOtherApps: true)
    // Without this macOS slows the timer of an app that is not in front, and the deck takes the panel for closed.
    activity = ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "Open note")
    let timer = Timer(timeInterval: 0.1, target: self, selector: #selector(tick), userInfo: nil, repeats: true)
    // Common modes, so it also runs while the window is dragged.
    RunLoop.main.add(timer, forMode: .common)
    tick()
  }

  private func build() {
    panel.level = .floating
    panel.hidesOnDeactivate = false
    panel.isReleasedWhenClosed = false
    panel.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]
    panel.delegate = self

    text.delegate = self
    text.isRichText = false
    text.allowsUndo = true
    text.font = .systemFont(ofSize: 15)
    text.textContainerInset = NSSize(width: 10, height: 10)
    text.autoresizingMask = [.width]
    text.isVerticallyResizable = true
    let scroll = NSScrollView()
    scroll.documentView = text
    scroll.hasVerticalScroller = true

    let save = NSButton(title: "Save ⌘↩", target: self, action: #selector(savePressed))
    save.keyEquivalent = "\r"
    save.keyEquivalentModifierMask = .command
    let cancel = NSButton(title: "Cancel", target: self, action: #selector(cancelPressed))
    cancel.keyEquivalent = "\u{1b}"
    status.textColor = .secondaryLabelColor
    status.stringValue = "Cancel keeps a draft"
    status.setContentHuggingPriority(.defaultLow, for: .horizontal)
    let row = NSStackView(views: [status, cancel, save])
    row.edgeInsets = NSEdgeInsets(top: 0, left: 12, bottom: 10, right: 12)
    let stack = NSStackView(views: [scroll, row])
    stack.orientation = .vertical
    stack.spacing = 10
    panel.contentView = stack

    // Without a menu, Command+V does nothing, and dictation tools often paste.
    let edit = NSMenu(title: "Edit")
    edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
    edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
    edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    let item = NSMenuItem()
    item.submenu = edit
    let menu = NSMenu()
    menu.addItem(item)
    NSApp.mainMenu = menu
  }

  /// Written on every change, so a crash loses nothing.
  func textDidChange(_ notification: Notification) { _ = keepDraft() }

  private func keepDraft() -> Bool {
    do {
      try Data(text.string.utf8).write(to: draft, options: .atomic)
      return true
    } catch {
      problem("The draft could not be kept")
      return false
    }
  }

  private func problem(_ message: String) {
    status.stringValue = message
    status.textColor = .systemRed
    NSSound.beep()
  }

  private func named(_ prefix: String) -> [URL] {
    let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
    return files.filter { $0.lastPathComponent.hasPrefix(prefix) }
  }
  private func waiting() -> [URL] { named("request-").filter { $0.pathExtension.isEmpty } }

  @objc private func tick() {
    if ticks % 10 == 0 { try? Data(draft.path.utf8).write(to: state, options: .atomic) }
    ticks += 1
    for request in waiting() {
      guard let word = try? String(contentsOf: request, encoding: .utf8), (try? FileManager.default.removeItem(at: request)) != nil else { continue }
      let result: Result
      switch word {
      case "save": result = save()
      case "cancel": result = cancel()
      default:
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
        result = .done
      }
      let answer = folder.appendingPathComponent(request.lastPathComponent.replacingOccurrences(of: "request-", with: "answer-"))
      try? Data(result.rawValue.utf8).write(to: answer, options: .atomic)
      if word != "focus", result == .done { finish() }
    }
  }

  private enum Result: String { case done, empty, failed }

  /// The draft goes only after the text is in the file. A crash between the two shows the draft again, and loses nothing.
  private func save() -> Result {
    guard !text.string.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      problem("Nothing to save yet")
      return .empty
    }
    guard append(text.string, heading: heading, into: into) else {
      problem("Not saved. The text is still here")
      return .failed
    }
    removeDraft(draft)
    return .done
  }

  private func cancel() -> Result {
    if text.string.isEmpty {
      removeDraft(draft)
      return .done
    }
    return keepDraft() ? .done : .failed
  }

  @objc private func savePressed() { if save() == .done { finish() } }
  @objc private func cancelPressed() { if cancel() == .done { finish() } }

  func windowShouldClose(_ sender: NSWindow) -> Bool {
    cancelPressed()
    return false
  }

  private func finish() -> Never {
    try? FileManager.default.removeItem(at: state)
    exit(0)
  }
}

@MainActor
func runNote() -> Never {
  guard let draft = value(of: "--draft").map(URL.init(fileURLWithPath:)), let into = value(of: "--into") else { fail("missing-file") }
  let folder = draft.deletingLastPathComponent()
  let lock = open(folder.appendingPathComponent("panel.lock").path, O_CREAT | O_RDWR | O_CLOEXEC, 0o600)
  guard lock >= 0 else { fail("no-folder") }
  guard flock(lock, LOCK_EX | LOCK_NB) == 0 else { reply(["opened": false]) }

  guard let original = readDraft(draft) else { fail("unreadable-draft") }

  let app = NSApplication.shared
  app.setActivationPolicy(.accessory)
  let panel = NotePanel(
    draft: draft, original: original, title: value(of: "--title") ?? "Note", heading: value(of: "--heading") ?? "", into: into)
  app.delegate = panel
  app.run()
  exit(0)
}
