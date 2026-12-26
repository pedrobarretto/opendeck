// Virtual key codes are physical ANSI positions (HIToolbox/Events.h).
const keyCodes: Record<string, number> = {
  a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13, e: 14, r: 15, y: 16, t: 17,
  1: 18, 2: 19, 3: 20, 4: 21, 6: 22, 5: 23, '=': 24, 9: 25, 7: 26, '-': 27, 8: 28, 0: 29, ']': 30, o: 31, u: 32,
  '[': 33, i: 34, p: 35, return: 36, l: 37, j: 38, "'": 39, k: 40, ';': 41, '\\': 42, ',': 43, '/': 44, n: 45, m: 46,
  '.': 47, tab: 48, space: 49, '`': 50, delete: 51, escape: 53,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111,
  f13: 105, f14: 107, f15: 113, f16: 106, f17: 64, f18: 79, f19: 80, f20: 90,
  left: 123, right: 124, down: 125, up: 126,
}

const modifierFlags: Record<string, number> = {
  shift: 0x20000, control: 0x40000, ctrl: 0x40000, option: 0x80000, alt: 0x80000, command: 0x100000, cmd: 0x100000, fn: 0x800000,
}

export const parseHotkey = (keys: string): { code: number; flags: number } | undefined => {
  const parts = keys.toLowerCase().split('+').map((part) => part.trim())
  const code = keyCodes[parts.at(-1) ?? '']
  const flags = parts.slice(0, -1).map((part) => modifierFlags[part])
  if (code === undefined || flags.includes(undefined)) return undefined
  return { code, flags: flags.reduce((sum: number, flag) => sum | (flag ?? 0), 0) }
}

const bringForward = (app: string) => `
const id = ${JSON.stringify(app)};
const running = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(id);
if (running.count == 0) throw new Error('app-not-running');
running.objectAtIndex(0).activateWithOptions(2);
let front = '';
for (let i = 0; i < 20 && front !== id; i++) {
  $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.05));
  front = ObjC.unwrap($.NSWorkspace.sharedWorkspace.frontmostApplication.bundleIdentifier);
}
if (front !== id) throw new Error('app-not-in-front');`

/**
 * JavaScript for Automation that posts one key press through CoreGraphics. It
 * needs only Accessibility, which the deck app already asks for, and not the
 * extra Automation prompt that System Events would trigger.
 */
export const hotkeyScript = ({ code, flags }: { code: number; flags: number }, app?: string) => `
ObjC.import('CoreGraphics'); ObjC.import('ApplicationServices'); ObjC.import('AppKit');
if (!$.AXIsProcessTrusted()) throw new Error('accessibility-denied');${app === undefined ? '' : bringForward(app)}
for (const down of [true, false]) {
  const event = $.CGEventCreateKeyboardEvent($(), ${code}, down);
  $.CGEventSetFlags(event, ${flags});
  $.CGEventPost($.kCGHIDEventTap, event);
  delay(0.02);
}`
