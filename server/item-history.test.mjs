import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BULK, itemHistory, parseHolders, parseStarts } from './item-history.mjs'

test('an item that entered the tier twice started the first time', () => {
  const starts = parseStarts('@2026-02-09T10:00:00Z\n\nab/wiki/AB-1.md\n\n@2026-02-01T10:00:00Z\n\nab/wiki/AB-1.md\n')
  assert.equal(starts.get('AB-1'), '2026-02-01T10:00:00Z')
})

test('a file that is not an item starts nothing', () => {
  assert.equal(parseStarts('@2026-02-09T10:00:00Z\n\nab/wiki/_index.md\nab/wiki/notes.md\n').size, 0)
})

test('an import of many items is not their start', () => {
  const files = Array.from({ length: BULK }, (_, i) => `ab/wiki/AB-${i}.md`).join('\n')
  assert.equal(parseStarts(`@2026-02-09T10:00:00Z\n\n${files}\n`).size, 0)
})

const claim = (id, name) => `+++ b/ab/wiki/${id}.md\n@@ -9,0 +10,3 @@\n+claimedBy:\n+  name: ${name}\n+  id: 11-22\n`

test('the newest claim names the last holder', () => {
  assert.equal(parseHolders(claim('AB-1', 'late') + claim('AB-1', 'early')).get('AB-1'), 'late')
})

test('a claim that was only removed names nobody', () => {
  assert.equal(parseHolders('+++ b/ab/output/AB-1.md\n@@ -10,3 +9,0 @@\n-claimedBy:\n-  name: gone\n').size, 0)
})

test('a name outside a claim is not a holder', () => {
  assert.equal(parseHolders('+++ b/ab/wiki/AB-1.md\n@@ -1 +1 @@\n+owner:\n+  name: someone\n').size, 0)
})

test('history is read once per vault commit', async () => {
  let head = 'one', logs = 0
  const run = async (_, args) => { if (args[0] === 'rev-parse') return head; logs += 1; return '' }
  await itemHistory('/nowhere/once', run)
  await itemHistory('/nowhere/once', run)
  assert.equal(logs, 2, 'the two logs of one reading')
  head = 'two'
  await itemHistory('/nowhere/once', run)
  assert.equal(logs, 4)
})

test('a vault without git gives no dates and does not throw', async () => {
  const h = await itemHistory('/nowhere/nogit', async () => { throw new Error('not a repository') })
  assert.equal(h.available, false)
  assert.equal(h.starts.size, 0)
})
