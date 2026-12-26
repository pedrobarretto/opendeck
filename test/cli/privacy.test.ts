import assert from 'node:assert/strict'
import { test } from 'node:test'
import { scan } from '../../scripts/privacy-check.ts'

const file = (text: string, name = 'src/a.ts') => ({ name, bytes: Buffer.from(text) })

test('finds personal words in any case, accents and file names, without repeating them', () => {
  const words = ['joao', 'northwind']
  assert.deepEqual(scan(file('one\nJoão was here'), words), ['src/a.ts:2  personal word #1'])
  const named = scan(file('fine', 'docs/Northwind.md'), words)
  assert.ok(named.length === 1 && !named.join().toLowerCase().includes('northwind'))
  assert.deepEqual(scan(file('nothing to see'), words), [])
  assert.deepEqual(scan(file('evaluate'), ['eval']), [])
  assert.equal(scan(file('eval_2030 EVAL-1'), ['eval']).length, 1)
})

test('finds home paths, addresses and tokens, and allows examples', () => {
  const home = ['', 'Users', 'someone', 'dev'].join('/')
  assert.match(scan(file(home), []).join(), /home path/)
  assert.match(scan(file(['a', 'b.test'].join('@')), []).join(), /e-mail/)
  assert.match(scan(file(`ghp_${'a'.repeat(36)}`), []).join(), /token/)
  assert.deepEqual(scan(file('me@example.com and icon@2x.png'), []), [])
})
