import CoreAudio
import CoreMediaIO
import Foundation

// Everything here reads properties. No device is ever opened.

private func audioAddress(_ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
  AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
}

private func audioObjects(_ selector: AudioObjectPropertySelector) -> [AudioObjectID]? {
  var address = audioAddress(selector)
  let system = AudioObjectID(kAudioObjectSystemObject)
  var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(system, &address, 0, nil, &size) == noErr else { return nil }
  var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
  guard AudioObjectGetPropertyData(system, &address, 0, nil, &size, &ids) == noErr else { return nil }
  return ids
}

/// Whether any item answers yes. `nil` when none does but some could not be asked.
private func anyOf<Item>(_ items: [Item], _ ask: (Item) -> Bool?) -> Bool? {
  let answers = items.map(ask)
  return answers.contains(true) ? true : answers.contains(nil) ? nil : false
}

private func audioFlag(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector) -> Bool? {
  var address = audioAddress(selector)
  var flag: UInt32 = 0
  var size = UInt32(MemoryLayout<UInt32>.size)
  return AudioObjectGetPropertyData(id, &address, 0, nil, &size, &flag) == noErr ? flag != 0 : nil
}

private func bundleID(ofAudioProcess id: AudioObjectID) -> String {
  var address = audioAddress(kAudioProcessPropertyBundleID)
  var name: Unmanaged<CFString>?
  var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
  guard AudioObjectGetPropertyData(id, &address, 0, nil, &size, &name) == noErr, let name else { return "" }
  return name.takeRetainedValue() as String
}

/// Whether this app or one of its helper processes plays or records sound now. `nil` before macOS 14.2.
func usesAudio(app: String) -> Bool? {
  audioObjects(kAudioHardwarePropertyProcessObjectList)?.contains { id in
    let owner = bundleID(ofAudioProcess: id)
    return (owner == app || owner.hasPrefix(app + ".")) && audioFlag(id, kAudioProcessPropertyIsRunning) == true
  }
}

/// A headset that only plays also counts as "running", so a whole-device flag cannot answer
/// this. The per-process list can, and before macOS 14.2 the answer is unknown.
private func microphoneInUse() -> Bool? {
  audioObjects(kAudioHardwarePropertyProcessObjectList).flatMap { anyOf($0) { audioFlag($0, kAudioProcessPropertyIsRunningInput) } }
}

private func cameraInUse() -> Bool? {
  var address = CMIOObjectPropertyAddress(
    mSelector: CMIOObjectPropertySelector(kCMIOHardwarePropertyDevices),
    mScope: CMIOObjectPropertyScope(kCMIOObjectPropertyScopeGlobal),
    mElement: CMIOObjectPropertyElement(kCMIOObjectPropertyElementMain))
  let system = CMIOObjectID(kCMIOObjectSystemObject)
  var size: UInt32 = 0
  guard CMIOObjectGetPropertyDataSize(system, &address, 0, nil, &size) == noErr else { return nil }
  var ids = [CMIOObjectID](repeating: 0, count: Int(size) / MemoryLayout<CMIOObjectID>.size)
  var used: UInt32 = 0
  guard CMIOObjectGetPropertyData(system, &address, 0, nil, size, &used, &ids) == noErr else { return nil }

  address.mSelector = CMIOObjectPropertySelector(kCMIODevicePropertyDeviceIsRunningSomewhere)
  return anyOf(ids) { id in
    var flag: UInt32 = 0
    return CMIOObjectGetPropertyData(id, &address, 0, nil, UInt32(MemoryLayout<UInt32>.size), &used, &flag) == noErr ? flag != 0 : nil
  }
}

func runDevices() -> Never {
  let json = { (flag: Bool?) -> Any in flag.map { $0 as Any } ?? NSNull() }
  reply(["microphone": json(microphoneInUse()), "camera": json(cameraInUse())])
}
