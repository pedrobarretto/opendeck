import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseConfig } from '../../src/core/config.ts'
import { parseHotkey } from '../../src/core/hotkey.ts'

const parse = (value: unknown) => parseConfig(JSON.stringify(value))

test('one broken slot is reported and the others still work', () => {
  const parsed = parse({ version: 1, slots: { good: { widget: 'shortcut' }, bad: { widget: 'shortcut', tap: { do: 'explode' } } } })
  assert.ok(parsed.ok)
  assert.equal(parsed.config.slots.good?.ok, true)
  assert.equal(parsed.config.slots.bad?.ok, false)
  assert.match(parsed.problems[0] ?? '', /slots\.bad/)
})

test('unreadable or unknown configs are rejected as a whole', () => {
  assert.equal(parseConfig('{ nope').ok, false)
  assert.equal(parse({ version: 2 }).ok, false)
  assert.equal(parse({ version: 1, typo: true }).ok, false)
})

test('a deck entry that points nowhere is a problem', () => {
  const parsed = parse({ version: 1, slots: {}, deck: [{ slot: 'ghost' }] })
  assert.match(parsed.problems.join(), /ghost/)
})

test('shortcuts are checked when the config is read', () => {
  assert.deepEqual(parseHotkey('Option+M'), { code: 46, flags: 0x80000 })
  assert.deepEqual(parseHotkey('cmd+shift+f5'), { code: 96, flags: 0x120000 })
  assert.equal(parseHotkey('hyper+m'), undefined)
  assert.equal(parseHotkey('option+'), undefined)
  const parsed = parse({ version: 1, slots: { a: { widget: 'shortcut', tap: { do: 'hotkey', keys: 'hyper+m' } } } })
  assert.match(parsed.problems.join(), /Unknown shortcut/)
})
