import EventKit
import Foundation

private func access() -> String {
  let status = EKEventStore.authorizationStatus(for: .event)
  if status == .notDetermined { return "notDetermined" }
  if #available(macOS 14, *) { return status == .fullAccess ? "granted" : "denied" }
  return status == .authorized ? "granted" : "denied"
}

/// Shows the system prompt. Only `calendar --request` may come here.
private func requestAccess(_ store: EKEventStore) {
  let answered = DispatchSemaphore(value: 0)
  let done: @Sendable (Bool, Error?) -> Void = { _, _ in answered.signal() }
  if #available(macOS 14, *) {
    store.requestFullAccessToEvents(completion: done)
  } else {
    store.requestAccess(to: .event, completion: done)
  }
  answered.wait()
}

/// Notes stay in this process. Only the links found in them leave it.
private func links(in event: EKEvent) -> [[String: String]] {
  let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)
  let sources = [("url", event.url?.absoluteString), ("location", event.location), ("notes", event.notes)]
  let found = sources.flatMap { from, text -> [[String: String]] in
    guard let text, let detector else { return [] }
    return detector.matches(in: text, range: NSRange(text.startIndex..., in: text))
      .compactMap { $0.url }
      .map { ["from": from, "url": $0.absoluteString] }
  }
  return Array(found.prefix(50))
}

func runCalendar() -> Never {
  let store = EKEventStore()
  if arguments.contains("--request"), access() == "notDetermined" { requestAccess(store) }
  let state = access()
  guard state == "granted", let hours = value(of: "--hours").flatMap(Double.init), hours > 0 else {
    reply(["access": state])
  }

  let now = Date()
  let range = store.predicateForEvents(withStart: now, end: now.addingTimeInterval(hours * 3600), calendars: nil)
  let events = store.events(matching: range).filter { $0.status != .canceled }.map { event -> [String: Any] in
    let start = event.startDate.timeIntervalSince1970 * 1000
    let me = event.attendees?.first { $0.isCurrentUser }
    return [
      // Repeats of one event share an identifier, so the start is part of the id.
      "id": "\(event.eventIdentifier ?? "") \(Int(start))",
      "title": event.title ?? "",
      "calendar": event.calendar?.title ?? "",
      "start": start,
      "end": event.endDate.timeIntervalSince1970 * 1000,
      "allDay": event.isAllDay,
      "declined": me?.participantStatus == .declined,
      "location": event.location ?? "",
      "url": event.url?.absoluteString ?? "",
      "links": links(in: event),
    ]
  }
  reply(["access": state, "events": events])
}
