import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { loadWidgets } from '../test-support/mount.mjs'

const ITEMS = [
  { id: 'AAA-1', title: 'first thing', status: 'TO DO', flowState: 'todo' },
  { id: 'AAA-2', title: 'second thing', status: 'DONE', flowState: 'done' },
  { id: 'AAA-3', title: 'third thing', status: 'DONE', flowState: 'done' },
]
const flush = () => new Promise((r) => setTimeout(r, 20))

async function mount(props, W) {
  const { React, createRoot, act } = W.mod
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  await act(async () => { root.render(React.createElement(W.mod.W0, props)); await flush() })
  return { el, root, act, React, rerender: (p) => act(async () => { root.render(React.createElement(W.mod.W0, p)); await flush() }) }
}
const api = () => async (p) => (p.startsWith('/api/items')
  ? { items: ITEMS }
  : { item: { ...ITEMS.find((i) => p.includes(i.id)), dependencies: [], parents: [], body: '' } })

const mod = await loadWidgets(['test-support/WorkItemsHost.jsx','widgets/Lanes.jsx', 'widgets/SprintSummary.jsx'])
const W = { mod }
after(() => mod.close())
const focus = (id, n = 1) => ({ label: id, spaces: ['aaa'], selectProject: true, open: { id, space: 'aaa' }, n })

test('an open deferred until the project loads still shows the item', async () => {
  globalThis.__api = api()
  const m = await mount({ spaces: ['aaa'], selected: new Set(), focus: null }, W)
  await m.rerender({ spaces: ['aaa'], selected: new Set(), focus: focus('AAA-2') })
  await m.rerender({ spaces: ['aaa'], selected: new Set(['aaa']), focus: focus('AAA-2') })
  assert.match(m.el.textContent, /second thing/)
})

test('a focus-open on first mount is not wiped by the project reset', async () => {
  globalThis.__api = api()
  const m = await mount({ spaces: ['aaa'], selected: new Set(['aaa']), focus: focus('AAA-3') }, W)
  assert.match(m.el.querySelector('.wi-crumb.cur')?.textContent ?? '', /AAA-3/)
})

test('going back from an opened item shows a table narrowed to that item', async () => {
  globalThis.__api = api()
  const m = await mount({ spaces: ['aaa'], selected: new Set(['aaa']), focus: focus('AAA-2') }, W)
  await m.act(async () => { m.el.querySelector('.fp-btn').click(); await flush() })
  const ids = [...m.el.querySelectorAll('.wi-row .wi-id')].map((n) => n.textContent)
  assert.deepEqual(ids, ['AAA-2'])
})

test('the opened item row is selected', async () => {
  globalThis.__api = api()
  const m = await mount({ spaces: ['aaa'], selected: new Set(['aaa']), focus: focus('AAA-2') }, W)
  await m.act(async () => { m.el.querySelector('.fp-btn').click(); await flush() })
  const row = m.el.querySelector('.wi-row')
  assert.equal(row.getAttribute('aria-current'), 'true')
  assert.equal(row.getAttribute('aria-selected'), null)
  assert.ok(row.classList.contains('sel'))
})

test('the selected row is scrolled into view', async () => {
  globalThis.__api = api()
  globalThis.__scrolled = []
  const m = await mount({ spaces: ['aaa'], selected: new Set(['aaa']), focus: focus('AAA-2') }, W)
  await m.act(async () => { m.el.querySelector('.fp-btn').click(); await flush() })
  assert.ok(globalThis.__scrolled.some((n) => n.getAttribute('aria-current') === 'true'))
})

test('a hidden opened item shows a hint that clears the filter', async () => {
  globalThis.__api = api()
  const m = await mount({ spaces: ['aaa'], selected: new Set(['aaa']), focus: focus('AAA-2') }, W)
  await m.act(async () => { m.el.querySelector('.fp-btn').click(); await flush() })
  const sel = m.el.querySelector('select')
  await m.act(async () => {
    const set = Object.getOwnPropertyDescriptor(sel.ownerDocument.defaultView.HTMLSelectElement.prototype, 'value').set
    set.call(sel, 'todo'); sel.dispatchEvent(new sel.ownerDocument.defaultView.Event('change', { bubbles: true })); await flush()
  })
  const hint = m.el.querySelector('.wi-hint')
  assert.ok(hint, 'hint visible')
  await m.act(async () => { hint.querySelector('button').click(); await flush() })
  assert.ok(!m.el.querySelector('.wi-hint'))
  assert.equal(m.el.querySelectorAll('.wi-row').length, 1)
})

test('an item chip tooltip carries the item title', async () => {
  const data = { spaces: [{ space: 'aaa', available: true, sprintActive: true, sprint: [{ name: 'S1' }], forecast: { basis: 'b', cycleTimeReason: 'r' }, lanes: [{
    lane: 'l', wip: 0, depth: 1, done: 0, blocked: 0, points: {},
    queues: { todo: [{ id: 'AAA-1', title: 'first thing' }], 'in-progress': [], done: [] } }] }] }
  const { React, createRoot, act } = mod
  const el = document.createElement('div'); document.body.appendChild(el)
  await act(async () => { createRoot(el).render(React.createElement(mod.W1, { data, onOpenItem() {} })); await flush() })
  assert.match(el.querySelector('.qchip').getAttribute('title'), /AAA-1 · first thing/)
})

test('a blocked-item chip in the sprint summary opens that item and names its title', async () => {
  const data = { spaces: [{ space: 'aaa', available: true, sprintActive: true, sprint: [{ name: 'S1' }], lanes: [{
    lane: 'l', wip: 0, depth: 1, done: 0, blocked: 1, points: {},
    queues: { todo: [{ id: 'AAA-1', title: 'first thing', blockedBy: ['AAA-9'] }], 'in-progress': [], done: [] } }] }] }
  const { React, createRoot, act } = mod
  const el = document.createElement('div'); document.body.appendChild(el)
  const got = []
  await act(async () => { createRoot(el).render(React.createElement(mod.W2, { data, onOpenItem: (p) => got.push(p) })); await flush() })
  const chip = el.querySelector('.qchip')
  assert.match(chip.getAttribute('title'), /AAA-1 · first thing/)
  await act(async () => { chip.click() })
  assert.deepEqual(got[0].open, { id: 'AAA-1', space: 'aaa' })
})

test('following a link in the opened item and going back shows and marks the linked item', async () => {
  globalThis.__api = async (p) => (p.startsWith('/api/items') ? { items: ITEMS }
    : { item: { ...ITEMS.find((i) => p.includes('id=AAA-2') ? i.id === 'AAA-2' : i.id === 'AAA-1'), dependencies: [{ id: 'AAA-2', title: 'second thing' }], relates: [{ id: 'AAA-2', title: 'second thing' }], parents: [], body: '' } })
  const m = await mount({ spaces: ['aaa'], selected: new Set(['aaa']), focus: focus('AAA-1') }, W)
  await m.act(async () => { m.el.querySelector('button.wi-link').click(); await flush() })
  await m.act(async () => { m.el.querySelector('.wi-crumb').click(); await flush() })
  const ids = [...m.el.querySelectorAll('.wi-row .wi-id')].map((n) => n.textContent)
  assert.deepEqual(ids, ['AAA-2'])
  assert.equal(m.el.querySelector('.wi-row').getAttribute('aria-current'), 'true')
})

test('clearing the preset with its x leaves no row marked', async () => {
  globalThis.__api = api()
  const m = await mount({ spaces: ['aaa'], selected: new Set(['aaa']), focus: focus('AAA-2') }, W)
  await m.act(async () => { m.el.querySelector('.fp-btn').click(); await flush() })
  assert.ok(m.el.querySelector('.wi-row[aria-current="true"]'), 'marked before the clear')
  await m.act(async () => { m.el.querySelector('.wi-preset').click(); await flush() })
  assert.equal(m.el.querySelectorAll('.wi-row').length, 3)
  assert.ok(!m.el.querySelector('[aria-current]'), 'no row marked')
})

test('changing the project filter clears the marked row', async () => {
  globalThis.__api = api()
  const m = await mount({ spaces: ['aaa', 'bbb'], selected: new Set(['aaa']), focus: focus('AAA-2') }, W)
  await m.act(async () => { m.el.querySelector('.fp-btn').click(); await flush() })
  assert.ok(m.el.querySelector('.wi-row[aria-current="true"]'), 'marked before the change')
  await m.rerender({ spaces: ['aaa', 'bbb'], selected: new Set(['aaa', 'bbb']), focus: focus('AAA-2') })
  assert.ok(!m.el.querySelector('[aria-current]'), 'no row marked')
})

const apiWith = (skipped) => async (p) => (p.startsWith('/api/items') ? { items: ITEMS, ...(skipped ? { skipped } : {}) } : {})
const loaded = { spaces: ['aaa'], selected: new Set(['aaa']), focus: null }

test('the list shows a skipped-files line when the reader skipped files', async () => {
  globalThis.__api = apiWith([{ path: 'aaa/raw/AAA-9.md', message: 'bad indentation' }])
  const m = await mount(loaded, W)
  assert.match(m.el.querySelector('.wi-skipped summary')?.textContent ?? '', /^1 file skipped$/)
})

test('the skipped-files line expands to each path and its message', async () => {
  globalThis.__api = apiWith([
    { path: 'aaa/raw/AAA-9.md', message: 'bad indentation' },
    { path: 'aaa/wiki/AAA-8.md', message: 'unexpected end' },
  ])
  const m = await mount(loaded, W)
  assert.match(m.el.querySelector('.wi-skipped summary').textContent, /^2 files skipped$/)
  const text = m.el.querySelector('.wi-skipped ul').textContent
  assert.match(text, /aaa\/raw\/AAA-9\.md: bad indentation/)
  assert.match(text, /aaa\/wiki\/AAA-8\.md: unexpected end/)
})

test('the list shows no skipped-files line when nothing was skipped', async () => {
  globalThis.__api = apiWith([])
  const m = await mount(loaded, W)
  assert.match(m.el.textContent, /first thing/)
  assert.equal(m.el.querySelector('.wi-skipped'), null)
})

test('the list shows no skipped-files line when the API sends no skipped field', async () => {
  globalThis.__api = apiWith(undefined)
  const m = await mount(loaded, W)
  assert.match(m.el.textContent, /first thing/)
  assert.equal(m.el.querySelector('.wi-skipped'), null)
})

const SPRINTED = [
  { id: 'AAA-1', title: 'nineteen', status: 'TO DO', flowState: 'todo', sprint: 'AAA-S19' },
  { id: 'AAA-2', title: 'unsprinted', status: 'TO DO', flowState: 'todo' },
  { id: 'AAA-3', title: 'carried', status: 'TO DO', flowState: 'todo', sprint: ['AAA-S8', 'AAA-S9'] },
]
const sprintedApi = () => async (p) => (p.startsWith('/api/items') ? { items: SPRINTED } : { item: null })
const cellOf = (m, id) => [...m.el.querySelectorAll('.wi-row')].find((r) => r.querySelector('.wi-id')?.textContent === id)
  ?.querySelector('.wi-sprint-cell')

test('the table shows each item\'s latest sprint, stacked when it carries several, and a dash when it has none', async () => {
  globalThis.__api = sprintedApi()
  const m = await mount({ spaces: ['aaa'], selected: new Set(['aaa']), focus: null }, W)
  assert.equal(cellOf(m, 'AAA-1').textContent, 'AAA-S19')
  const carried = cellOf(m, 'AAA-3').querySelector('.wi-sprint')
  assert.equal(carried.textContent, 'AAA-S9')
  assert.ok(carried.classList.contains('stacked'))
  assert.equal(cellOf(m, 'AAA-2').textContent, '—')
})

test('sorting by sprint orders the latest sprint naturally (S9 before S19), items with none last', async () => {
  globalThis.__api = sprintedApi()
  const m = await mount({ spaces: ['aaa'], selected: new Set(['aaa']), focus: null }, W)
  await m.act(async () => { m.el.querySelector('button[title="Sort by sprint"]').click(); await flush() })
  const ids = [...m.el.querySelectorAll('.wi-row .wi-id')].map((n) => n.textContent)
  assert.deepEqual(ids, ['AAA-3', 'AAA-1', 'AAA-2'])
})

// A claimed item stands out — live (marker, holder, age), expired, or none.
const CLAIMED = [
  { id: 'AAA-1', title: 'live claim', status: 'IN PROGRESS', flowState: 'in-progress',
    claim: { by: 'lane-a', at: new Date(Date.now() - 3 * 3600_000).toISOString(), expires: new Date(Date.now() + 3600_000).toISOString() } },
  { id: 'AAA-2', title: 'expired claim', status: 'IN PROGRESS', flowState: 'in-progress',
    claim: { by: 'lane-b', at: '2026-01-01T00:00:00Z', expires: '2026-01-01T12:00:00Z' } },
  { id: 'AAA-3', title: 'unclaimed', status: 'TO DO', flowState: 'todo', claim: null },
]
const claimedApi = () => async (p) => (p.startsWith('/api/items') ? { items: CLAIMED } : { item: null })
const rowOf = (m, id) => [...m.el.querySelectorAll('.wi-row')].find((r) => r.querySelector('.wi-id')?.textContent === id)

test('a live claim shows a marker with the holder and the claim age', async () => {
  globalThis.__api = claimedApi()
  const m = await mount(loaded, W)
  const chip = rowOf(m, 'AAA-1').querySelector('.wi-claim')
  assert.ok(chip.classList.contains('live'))
  assert.equal(chip.querySelector('.wi-claim-by').textContent, 'lane-a')
  assert.equal(chip.querySelector('.wi-claim-age').textContent, '3h')
})

test('a row with a live claim is marked as claimed', async () => {
  globalThis.__api = claimedApi()
  const m = await mount(loaded, W)
  assert.ok(rowOf(m, 'AAA-1').classList.contains('claimed'))
})

test('an expired claim shows as expired, and its row is not marked as claimed', async () => {
  globalThis.__api = claimedApi()
  const m = await mount(loaded, W)
  const row = rowOf(m, 'AAA-2')
  const chip = row.querySelector('.wi-claim')
  assert.ok(chip.classList.contains('expired'))
  assert.match(chip.textContent, /expired/)
  assert.ok(!row.classList.contains('claimed'))
})

test('an unclaimed item shows no claim marker', async () => {
  globalThis.__api = claimedApi()
  const m = await mount(loaded, W)
  const row = rowOf(m, 'AAA-3')
  assert.equal(row.querySelector('.wi-claim'), null)
  assert.ok(!row.classList.contains('claimed'))
})

test('sorting by claim puts live claims first, then expired, then unclaimed', async () => {
  globalThis.__api = async (p) => (p.startsWith('/api/items') ? { items: [CLAIMED[2], CLAIMED[1], CLAIMED[0]] } : {})
  const m = await mount(loaded, W)
  await m.act(async () => { m.el.querySelector('button[title="Sort by claimed"]').click(); await flush() })
  assert.deepEqual([...m.el.querySelectorAll('.wi-row .wi-id')].map((n) => n.textContent), ['AAA-1', 'AAA-2', 'AAA-3'])
})

test('the opened item shows its claim in the header', async () => {
  globalThis.__api = async (p) => (p.startsWith('/api/items') ? { items: CLAIMED }
    : { item: { ...CLAIMED[0], dependencies: [], parents: [], body: '' } })
  const m = await mount({ spaces: ['aaa'], selected: new Set(['aaa']), focus: focus('AAA-1') }, W)
  assert.equal(m.el.querySelector('.wi-ihead .wi-claim .wi-claim-by')?.textContent, 'lane-a')
})

// ── URL navigation (MOS-289) ───────────────────────────────────────────────────────────
const crumb = (m) => m.el.querySelector('.wi-crumb.cur')?.textContent ?? ''
const hash = () => window.location.hash
const loadedProps = { spaces: ['aaa'], selected: new Set(['aaa']), focus: null }
const historyBack = (m) => m.act(async () => { window.history.back(); await flush() })
const historyForward = (m) => m.act(async () => { window.history.forward(); await flush() })

test('opening a row puts the item in the URL; browser Back returns to the table, Forward reopens it', async () => {
  globalThis.__startHash = '#/tab/backlog'
  globalThis.__api = api()
  const m = await mount(loadedProps, W)
  await m.act(async () => { rowOf(m, 'AAA-2').click(); await flush() })
  assert.equal(hash(), '#/tab/backlog/item/aaa/AAA-2')
  assert.match(crumb(m), /AAA-2/)
  await historyBack(m)
  assert.equal(hash(), '#/tab/backlog')
  assert.equal(crumb(m), '')
  assert.ok(rowOf(m, 'AAA-1'), 'the table is back')
  await historyForward(m)
  assert.match(crumb(m), /AAA-2/)
})

test('a link followed inside an item is one entry each; Back walks the chain', async () => {
  globalThis.__startHash = '#/tab/backlog'
  globalThis.__api = async (p) => (p.startsWith('/api/items')
    ? { items: ITEMS }
    : { item: { ...ITEMS.find((i) => p.includes(i.id)), dependencies: p.includes('AAA-1') ? [{ id: 'AAA-2', title: 'second thing' }] : [], parents: [], body: '' } })
  const m = await mount(loadedProps, W)
  await m.act(async () => { rowOf(m, 'AAA-1').click(); await flush() })
  await m.act(async () => { m.el.querySelector('.wi-link').click(); await flush() })
  assert.equal(hash(), '#/tab/backlog/item/aaa/AAA-2')
  assert.match(m.el.querySelector('.wi-crumbs').textContent, /AAA-1.*AAA-2/)
  await historyBack(m)
  assert.equal(hash(), '#/tab/backlog/item/aaa/AAA-1')
  assert.equal(crumb(m), 'AAA-1')
})

test('the in-widget back button goes through browser history and agrees with it', async () => {
  globalThis.__startHash = '#/tab/backlog'
  globalThis.__api = api()
  const m = await mount(loadedProps, W)
  await m.act(async () => { rowOf(m, 'AAA-3').click(); await flush() })
  assert.equal(window.history.state.depth, 1, 'opening is one new in-app entry')
  await m.act(async () => { m.el.querySelector('.fp-btn').click(); await flush() })
  assert.equal(hash(), '#/tab/backlog')
  assert.ok(rowOf(m, 'AAA-1'))
  await historyForward(m)
  assert.match(crumb(m), /AAA-3/)
})

test('the table keeps its scroll position across an open and Back', async () => {
  globalThis.__startHash = '#/tab/backlog'
  globalThis.__api = api()
  const m = await mount(loadedProps, W)
  // jsdom does not lay out, so scrollTop is a plain stored value here
  Object.defineProperty(window.HTMLElement.prototype, 'scrollTop', { get() { return this._st ?? 0 }, set(v) { this._st = v }, configurable: true })
  const scroller = () => m.el.querySelector('.wi-scroll')
  // The first open reveals the clicked row (existing behaviour, once per item); scroll after it.
  await m.act(async () => { rowOf(m, 'AAA-2').click(); await flush() })
  await historyBack(m)
  scroller().scrollTop = 120
  await m.act(async () => { scroller().dispatchEvent(new window.Event('scroll')); await flush() })
  await m.act(async () => { rowOf(m, 'AAA-2').click(); await flush() })
  await historyBack(m)
  assert.equal(scroller().scrollTop, 120)
})

test('a URL carrying an item opens that item on load', async () => {
  globalThis.__startHash = '#/tab/backlog/item/aaa/AAA-3'
  globalThis.__api = api()
  const m = await mount(loadedProps, W)
  assert.match(crumb(m), /AAA-3/)
  assert.equal(hash(), '#/tab/backlog/item/aaa/AAA-3')
})

test('a URL item whose project is not selected still opens, and the project loads behind it', async () => {
  globalThis.__startHash = '#/tab/backlog/item/aaa/AAA-1'
  globalThis.__api = api()
  const m = await mount({ spaces: ['aaa'], selected: new Set(), focus: null }, W)
  assert.match(crumb(m), /AAA-1/)
  await m.rerender({ spaces: ['aaa'], selected: new Set(['aaa']), focus: null })
  assert.match(crumb(m), /AAA-1/, 'the project arriving later does not close the item')
})

test('an item the API does not know falls back to the table with a notice', async () => {
  globalThis.__startHash = '#/tab/backlog/item/aaa/NOPE-9'
  globalThis.__api = async (p) => (p.startsWith('/api/items') ? { items: ITEMS } : { available: false, reason: 'no such item NOPE-9' })
  const m = await mount(loadedProps, W)
  assert.equal(crumb(m), '')
  assert.ok(rowOf(m, 'AAA-1'), 'the table is shown')
  assert.match(m.el.querySelector('.host-notice')?.textContent ?? '', /NOPE-9 could not be opened/)
  assert.equal(hash(), '#/tab/backlog')
})

test('typing in the filter or sorting adds no history entry', async () => {
  globalThis.__startHash = '#/tab/backlog'
  globalThis.__api = api()
  const m = await mount(loadedProps, W)
  const before = window.history.length
  const input = m.el.querySelector('.wi-search')
  await m.act(async () => {
    const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    set.call(input, 'second'); input.dispatchEvent(new window.Event('input', { bubbles: true })); await flush()
  })
  await m.act(async () => { m.el.querySelector('.wi-th, th')?.click(); await flush() })
  assert.equal(window.history.length, before)
  assert.equal(hash(), '#/tab/backlog')
})
