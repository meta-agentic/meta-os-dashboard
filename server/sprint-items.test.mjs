import { test } from 'node:test'
import assert from 'node:assert/strict'
import { backlogFromVault } from './backlog-schema.mjs'
import { sprintItemsFrom, sprintRows } from './sprint-items.mjs'

const item = (id, status, sprint, extra = {}) => ({ fm: { kind: 'story', id, title: id, status, sprint, ...extra } })
const sprint = (id, state, extra = {}) => ({ fm: { kind: 'sprint', sprintId: id, state, start: '2026-03-10', end: '2026-03-17', ...extra }, stem: id })
const history = (starts = {}, holders = {}) => ({ starts: new Map(Object.entries(starts)), holders: new Map(Object.entries(holders)) })

const rowsOf = (items, sp, h) => {
  const d = backlogFromVault({ items, sprintDocs: [sp] })
  return sprintRows('ab', d, d.sprints[0], h)
}

test('the roster is what names the sprint and what it committed, without epics', () => {
  const rows = rowsOf(
    [item('A-1', 'TO DO', 'S1'), item('A-2', 'TO DO', null), item('A-3', 'TO DO', null), item('A-4', 'TO DO', 'S1', { kind: 'epic' })],
    sprint('S1', 'active', { committed: ['A-2'] }),
  )
  assert.deepEqual(rows.map((r) => r.id).sort(), ['A-1', 'A-2'])
})

test('work finished before an open sprint started is left out', () => {
  assert.equal(rowsOf([item('A-1', 'DONE', 'S1', { completed: '2026-03-09' })], sprint('S1', 'active')).length, 0)
})

test('a start on record wins over the claim', () => {
  const held = { claimedBy: { name: 'lane-a', id: 'x' }, claimedAt: '2026-03-12T08:00:00Z' }
  const [r] = rowsOf([item('A-1', 'IN PROGRESS', 'S1', held)], sprint('S1', 'active'), history({ 'A-1': '2026-03-11T08:00:00Z' }))
  assert.equal(r.started, '2026-03-11T08:00:00Z')
})

test('without a start on record the claim dates it', () => {
  const held = { claimedBy: { name: 'lane-a', id: 'x' }, claimedAt: '2026-03-12T08:00:00Z' }
  const [r] = rowsOf([item('A-1', 'IN PROGRESS', 'S1', held)], sprint('S1', 'active'))
  assert.equal(r.started, '2026-03-12T08:00:00Z')
})

test('a done item without a start on record has none', () => {
  const [r] = rowsOf([item('A-1', 'DONE', 'S1', { completed: '2026-03-12' })], sprint('S1', 'active'), history())
  assert.equal(r.started, null)
})

test('an item put back to waiting is not started', () => {
  const [r] = rowsOf([item('A-1', 'TO DO', 'S1')], sprint('S1', 'active'), history({ 'A-1': '2026-03-11T08:00:00Z' }))
  assert.equal(r.started, null)
})

test('a done item names who held it last', () => {
  const [r] = rowsOf([item('A-1', 'DONE', 'S1', { completed: '2026-03-12' })], sprint('S1', 'active'), history({}, { 'A-1': 'lane-b' }))
  assert.equal(r.lastHolder, 'lane-b')
})

const twoSprints = backlogFromVault({
  items: [item('A-1', 'TO DO', 'S1'), item('A-2', 'TO DO', 'S2')],
  sprintDocs: [sprint('S1', 'closed'), sprint('S2', 'active')],
})
const source = { load: async (b) => { if (b.space === 'bad') throw new Error('unreadable'); return twoSprints }, historyOf: () => null }

test('with no sprint asked for, the active one is shown', async () => {
  assert.deepEqual((await sprintItemsFrom([{ space: 'ab' }], '', source)).items.map((r) => r.id), ['A-2'])
})

test('a closed sprint can be asked for', async () => {
  assert.deepEqual((await sprintItemsFrom([{ space: 'ab' }], 'S1', source)).items.map((r) => r.id), ['A-1'])
})

test('one unreadable space does not hide the others', async () => {
  const got = await sprintItemsFrom([{ space: 'bad' }, { space: 'ab' }], '', source)
  assert.deepEqual([got.items.length, got.failed], [1, [{ space: 'bad', reason: 'unreadable' }]])
})
