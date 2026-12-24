import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { loadWidgets } from '../test-support/mount.mjs'

const mod = await loadWidgets(['widgets/SprintTable.jsx'])
after(() => mod.close())
const flush = () => new Promise((r) => setTimeout(r, 20))

const row = (id, extra) => ({
  space: 'aaa', sprint: 'S2', id, title: `title ${id}`, status: 'TO DO', flowState: 'todo',
  storyPoints: null, claim: null, lastHolder: null, started: null, completed: null, ...extra,
})
const DATA = {
  available: true, sprint: null, failed: [],
  sprints: [
    { space: 'aaa', id: 'S1', status: 'CLOSED', start: '2026-03-01', end: '2026-03-08' },
    { space: 'aaa', id: 'S2', status: 'IN PROGRESS', start: '2026-03-09', end: '2026-03-16' },
    { space: 'bbb', id: 'B1', status: 'IN PROGRESS', start: '2026-03-09', end: '2026-03-16' },
  ],
  items: [
    row('AAA-10', { storyPoints: 5 }),
    row('AAA-9', { status: 'DONE', flowState: 'done', storyPoints: 3, lastHolder: 'lane-b', started: '2026-03-10T12:00:00Z', completed: '2026-03-11' }),
    row('AAA-11'),
    row('BBB-1', { space: 'bbb', sprint: 'B1' }),
  ],
}

async function mount(props = {}) {
  const asked = []
  globalThis.__api = async (p) => { asked.push(p); return p.includes('sprint=S1') ? { ...DATA, sprint: 'S1', items: [] } : DATA }
  const { React, createRoot, act } = mod
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  await act(async () => { root.render(React.createElement(mod.W0, props)); await flush() })
  const ids = () => [...el.querySelectorAll('tbody .wi-id')].map((x) => x.textContent)
  const click = (node) => act(async () => { node.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); await flush() })
  const head = (label) => [...el.querySelectorAll('.wi-sort')].find((b) => b.textContent.startsWith(label))
  return { el, act, asked, ids, click, head }
}

test('a row shows the eight values, and a dash for each unknown one', async () => {
  const { el } = await mount({ selected: new Set(['aaa']) })
  const cells = (id) => [...[...el.querySelectorAll('tbody tr')].find((r) => r.textContent.includes(id)).cells].map((c) => c.textContent)
  assert.deepEqual(cells('AAA-9'), ['AAA', 'AAA-9', 'title AAA-9', 'done', 'lane-b', '3', '2026-03-10', '2026-03-11'])
  assert.deepEqual(cells('AAA-11'), ['AAA', 'AAA-11', 'title AAA-11', 'to do', '—', '—', '—', '—'])
})

test('the project filter limits the rows', async () => {
  const { ids } = await mount({ selected: new Set(['bbb']) })
  assert.deepEqual(ids(), ['BBB-1'])
})

test('story ids sort by number', async () => {
  const { ids, click, head } = await mount({ selected: new Set(['aaa']) })
  await click(head('story'))
  assert.deepEqual(ids(), ['AAA-9', 'AAA-10', 'AAA-11'])
})

test('a story without points sorts last in both directions', async () => {
  const { ids, click, head } = await mount({ selected: new Set(['aaa']) })
  await click(head('SP'))
  assert.deepEqual(ids(), ['AAA-9', 'AAA-10', 'AAA-11'])
  await click(head('SP'))
  assert.deepEqual(ids(), ['AAA-10', 'AAA-9', 'AAA-11'])
})

test('a click opens the story', async () => {
  const opened = []
  const { el, click } = await mount({ selected: new Set(['bbb']), onOpenItem: (x) => opened.push(x) })
  await click(el.querySelector('tbody tr'))
  assert.deepEqual(opened[0].open, { id: 'BBB-1', space: 'bbb' })
})

test('choosing a sprint asks for that sprint', async () => {
  const { el, act, asked } = await mount()
  const pick = el.querySelector('select')
  await act(async () => { pick.value = 'S1'; pick.dispatchEvent(new window.Event('change', { bubbles: true })); await flush() })
  assert.equal(asked.at(-1), '/api/sprint-items?sprint=S1')
  assert.match(el.textContent, /no stories in this sprint/)
})

test('a server that does not answer is said, not shown as an empty sprint', async () => {
  const { React, createRoot, act } = mod
  globalThis.__api = async () => { throw new Error('no route') }
  const el = document.createElement('div')
  await act(async () => { createRoot(el).render(React.createElement(mod.W0, {})); await flush() })
  assert.match(el.textContent, /unavailable — no route/)
})
