import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { endeavours } from './endeavours.mjs'

const goal = (id, extra = '') => `---\nkind: endeavour\nid: ${id}\ntitle: t\noutcome: o\nstate: proposed\n${extra}---\n`
const item = (id, status, extra = '') => `---\nkind: story\nid: ${id}\ntitle: t\nstatus: ${status}\n${extra}---\n`

function vault(t, files) {
  const base = mkdtempSync(path.join(os.tmpdir(), 'end-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(base, rel)), { recursive: true })
    writeFileSync(path.join(base, rel), text)
  }
  return [{ space: 'aa', path: path.join(base, 'aa') }]
}
const ON = { 'aa/_backlog-meta.yaml': 'aspects:\n  roadmap: goals\n' }

test('a space that names no folder has no endeavours', async (t) => {
  const got = await endeavours(vault(t, { 'aa/_backlog-meta.yaml': 'x: 1\n', 'aa/goals/raw/AA-E1.md': goal('AA-E1') }))
  assert.deepEqual([got.using, got.endeavours], [0, []])
})

test('the folder comes from the space configuration', async (t) => {
  const got = await endeavours(vault(t, { ...ON, 'aa/goals/raw/AA-E1.md': goal('AA-E1') }))
  assert.deepEqual(got.endeavours.map((e) => e.id), ['AA-E1'])
})

test('they are ordered by horizon', async (t) => {
  const got = await endeavours(vault(t, {
    ...ON, 'aa/goals/raw/AA-E1.md': goal('AA-E1', 'horizon: later\n'), 'aa/goals/raw/AA-E2.md': goal('AA-E2', 'horizon: now\n'),
  }))
  assert.deepEqual(got.endeavours.map((e) => e.id), ['AA-E2', 'AA-E1'])
})

test('an epic counts its done items and leaves aborted ones out', async (t) => {
  const got = await endeavours(vault(t, {
    ...ON,
    'aa/goals/raw/AA-E1.md': goal('AA-E1', 'milestones:\n- name: n\n  condition: c\n  needs: [AA-1]\n'),
    'aa/raw/AA-1.md': '---\nkind: epic\nid: AA-1\ntitle: big\nstatus: TO DO\n---\n',
    'aa/output/AA-2.md': item('AA-2', 'DONE', 'epic: AA-1\n'),
    'aa/raw/AA-3.md': item('AA-3', 'TO DO', 'epic: AA-1\n'),
    'aa/raw/AA-4.md': item('AA-4', 'NO GO', 'epic: AA-1\n'),
  }))
  assert.deepEqual([got.needs['AA-1'].done, got.needs['AA-1'].total], [1, 2])
})

test('an umbrella epic counts the stories below its epics', async (t) => {
  const got = await endeavours(vault(t, {
    ...ON,
    'aa/goals/raw/AA-E1.md': goal('AA-E1', 'milestones:\n- name: n\n  condition: c\n  needs: [AA-1]\n'),
    'aa/raw/AA-1.md': '---\nkind: epic\nid: AA-1\ntitle: big\nstatus: TO DO\n---\n',
    'aa/raw/AA-2.md': '---\nkind: epic\nid: AA-2\ntitle: part\nstatus: TO DO\nepic: AA-1\n---\n',
    'aa/output/AA-3.md': item('AA-3', 'DONE', 'epic: AA-2\n'),
  }))
  assert.deepEqual([got.needs['AA-1'].done, got.needs['AA-1'].total], [1, 1])
})
