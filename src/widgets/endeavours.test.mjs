import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { loadWidgets } from '../test-support/mount.mjs'

const mod = await loadWidgets(['widgets/Endeavours.jsx'])
after(() => mod.close())
const flush = () => new Promise((r) => setTimeout(r, 20))
const goal = (space, id, over) => ({
  space, id, title: `goal ${id}`, outcome: 'o', state: 'proposed', horizon: 'now',
  milestones: [{ name: 'first', condition: 'seen', trigger: null, reached: null, needs: ['AA-1'] }], ...over,
})
const DATA = {
  available: true, using: 2, endeavours: [goal('aa', 'AA-E1'), goal('bb', 'BB-E1')],
  needs: { 'AA-1': { space: 'aa', status: 'TO DO', title: 'big', epic: true, done: 1, total: 2 } },
}

async function mount(data, props = {}) {
  globalThis.__api = async () => data
  const { React, createRoot, act } = mod
  const el = document.createElement('div')
  document.body.appendChild(el)
  await act(async () => { createRoot(el).render(React.createElement(mod.W0, props)); await flush() })
  return { el, act }
}

test('a milestone shows how far each epic it needs has come', async () => {
  const { el } = await mount({ ...DATA, endeavours: [goal('aa', 'AA-E1')] })
  assert.equal(el.querySelector('.bar-val').textContent, '1/2')
})

test('the project filter hides other projects', async () => {
  const { el } = await mount(DATA, { selected: new Set(['bb']) })
  assert.deepEqual([...el.querySelectorAll('summary .mono')].map((x) => x.textContent), ['BB-E1'])
})

test('with no project using them it says so', async () => {
  const { el } = await mount({ available: true, using: 0, endeavours: [], needs: {} })
  assert.match(el.textContent, /no project uses endeavours/)
})

test('a click on an epic opens it', async () => {
  const opened = []
  const { el, act } = await mount({ ...DATA, endeavours: [goal('aa', 'AA-E1')] }, { onOpenItem: (x) => opened.push(x) })
  await act(async () => { el.querySelector('.bar-row').dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
  assert.equal(JSON.stringify(opened[0]).includes('AA-1'), true)
})
