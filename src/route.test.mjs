import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseRoute, formatRoute, createRouter } from './route.js'

// A window with a real session history: entries, an index, popstate on traversal, and
// pushState/replaceState that stay silent, as in a browser.
function fakeWindow(startHash = '') {
  const entries = [{ hash: startHash, state: null }]
  let i = 0
  const handlers = { popstate: new Set(), hashchange: new Set() }
  const win = {
    location: { get hash() { return entries[i].hash } },
    history: {
      get state() { return entries[i].state },
      pushState(state, _t, url) { entries.splice(i + 1); entries.push({ hash: url, state }); i++ },
      replaceState(state, _t, url) { entries[i] = { hash: url, state } },
      go(n) { i = Math.max(0, Math.min(entries.length - 1, i + n)); handlers.popstate.forEach((fn) => fn()) },
      back() { win.history.go(-1) },
    },
    addEventListener: (t, fn) => handlers[t]?.add(fn),
    removeEventListener: (t, fn) => handlers[t]?.delete(fn),
  }
  return win
}

test('a tab route round-trips', () => {
  const r = { tab: 'backlog', item: null }
  assert.equal(formatRoute(r), '#/tab/backlog')
  assert.deepEqual(parseRoute('#/tab/backlog'), { tab: 'backlog', item: null, bad: false })
})

test('a tab-and-item route round-trips', () => {
  const r = { tab: 'backlog', item: { space: 'mos', id: 'MOS-289' } }
  assert.equal(formatRoute(r), '#/tab/backlog/item/mos/MOS-289')
  assert.deepEqual(parseRoute(formatRoute(r)), { ...r, bad: false })
})

test('no hash is no route, and not an error', () => {
  assert.deepEqual(parseRoute(''), { tab: null, item: null, bad: false })
  assert.deepEqual(parseRoute('#'), { tab: null, item: null, bad: false })
})

test('malformed hashes are flagged bad and never throw', () => {
  for (const h of ['#/nope', '#/tab', '#/tab/a/item/mos', '#/tab/a/item/mos/X/extra', '#/tab/%E0%A4%A', '#/tab/a b', '#/tab/../x']) {
    assert.equal(parseRoute(h).bad, true, h)
  }
})

test('a tab with a broken item keeps the tab and is flagged bad', () => {
  assert.deepEqual(parseRoute('#/tab/backlog/item/mos'), { tab: 'backlog', item: null, bad: true })
})

test('ids carrying URL syntax are refused, not passed on to the API', () => {
  assert.equal(parseRoute('#/tab/backlog/item/mos/MOS-1%26space%3Dx').bad, true)
  assert.equal(parseRoute('#/tab/backlog/item/mos/%2e%2e%2fsecret').bad, true)
})

test('push adds an entry; Back and Forward restore tab, item and trail from the URL', () => {
  const win = fakeWindow('#/tab/backlog')
  const router = createRouter(win)
  const seen = []
  router.subscribe((r) => seen.push(r))

  router.push({ tab: 'backlog', item: { space: 'mos', id: 'A' } }, [])
  router.push({ tab: 'backlog', item: { space: 'mos', id: 'B' } }, [{ space: 'mos', id: 'A' }])
  assert.equal(router.get().item.id, 'B')
  assert.deepEqual(router.get().trail, [{ space: 'mos', id: 'A' }])
  assert.equal(router.get().depth, 2)

  win.history.back() // browser Back
  assert.equal(router.get().item.id, 'A')
  assert.deepEqual(router.get().trail, [])
  assert.equal(seen.at(-1).item.id, 'A')

  win.history.back()
  assert.equal(router.get().item, null) // the table
  win.history.go(2) // browser Forward twice
  assert.equal(router.get().item.id, 'B')
})

test('a tab switch is its own entry, and Back returns to the previous tab', () => {
  const win = fakeWindow('#/tab/sprint')
  const router = createRouter(win)
  router.push({ tab: 'flow', item: null })
  assert.equal(router.get().tab, 'flow')
  win.history.back()
  assert.equal(router.get().tab, 'sprint')
})

test('replace rewrites the entry without adding one', () => {
  const win = fakeWindow('')
  const router = createRouter(win)
  router.replace({ tab: 'sprint', item: null })
  assert.equal(router.get().tab, 'sprint')
  win.history.back() // nothing behind it
  assert.equal(router.get().tab, 'sprint')
})

test('Back on an entry opened by a link goes to that tab\u2019s table instead of leaving', () => {
  const win = fakeWindow('#/tab/backlog/item/mos/MOS-289')
  const router = createRouter(win)
  assert.equal(router.get().depth, 0)
  router.back()
  assert.deepEqual([router.get().tab, router.get().item], ['backlog', null])
})

test('Back inside the app uses browser history', () => {
  const win = fakeWindow('#/tab/backlog')
  const router = createRouter(win)
  router.push({ tab: 'backlog', item: { space: 'mos', id: 'A' } })
  router.back()
  assert.equal(router.get().item, null)
})

test('go(n) walks n steps along the chain: a breadcrumb', () => {
  const win = fakeWindow('#/tab/backlog')
  const router = createRouter(win)
  router.push({ tab: 'backlog', item: { space: 'mos', id: 'A' } }, [])
  router.push({ tab: 'backlog', item: { space: 'mos', id: 'B' } }, [{ space: 'mos', id: 'A' }])
  router.push({ tab: 'backlog', item: { space: 'mos', id: 'C' } }, [{ space: 'mos', id: 'A' }, { space: 'mos', id: 'B' }])
  router.go(2)
  assert.equal(router.get().item.id, 'A')
})

test('a corrupt history state is ignored', () => {
  const win = fakeWindow('#/tab/backlog/item/mos/A')
  win.history.replaceState({ depth: 'x', trail: [{ id: '../../etc', space: 'mos' }, 7, null] }, '', '#/tab/backlog/item/mos/A')
  const r = createRouter(win).get()
  assert.equal(r.depth, 0)
  assert.deepEqual(r.trail, [])
})

test('unsubscribe stops notifications', () => {
  const win = fakeWindow('#/tab/a')
  const router = createRouter(win)
  let n = 0
  const off = router.subscribe(() => { n++ })
  router.push({ tab: 'b', item: null })
  off()
  router.push({ tab: 'c', item: null })
  assert.equal(n, 1)
})
