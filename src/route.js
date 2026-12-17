// The dashboard's navigation lives in the URL hash (MOS-289):
//
//   #/tab/<tab-id>
//   #/tab/<tab-id>/item/<space>/<item-id>
//
// Hash routes need no server rewrites, so the same URLs work in the dev server, the built
// SPA and the static Pages build. A tab id is its group id (tabs.js), which is a fixed
// slug and not a per-user value, so a shared tab link resolves for everyone.
//
// Each history entry carries { depth, trail } in history.state: `depth` counts the
// in-app entries behind it (0 = the page was opened by a link), `trail` is the chain of
// items walked through to reach the open one, which the breadcrumbs show. Both are read
// back from the browser on every popstate, so Back, Forward and reload agree with the
// URL and nothing is kept by hand.
//
// Filters, sort and search text are deliberately not part of any route.

const SEGMENT = /^[A-Za-z0-9._-]{1,64}$/ // the URL is untrusted input: ids reach API queries
const MAX_TRAIL = 50

const EMPTY = Object.freeze({ tab: null, item: null, bad: false })

// '#/tab/backlog/item/mos/MOS-289' → { tab: 'backlog', item: { space: 'mos', id: 'MOS-289' }, bad: false }.
// An empty hash is not an error (no route yet); anything else that does not parse is `bad`,
// and the caller falls back to the default tab with a notice.
export function parseRoute(hash) {
  const raw = String(hash ?? '').replace(/^#/, '')
  if (!raw || raw === '/') return EMPTY
  let parts
  try { parts = raw.replace(/^\//, '').split('/').map(decodeURIComponent) } catch { return { ...EMPTY, bad: true } }
  const [kind, tab, kind2, space, id, ...rest] = parts
  const ok = kind === 'tab' && SEGMENT.test(tab ?? '') && rest.length === 0
  if (!ok) return { ...EMPTY, bad: true }
  if (kind2 === undefined) return { tab, item: null, bad: false }
  if (kind2 === 'item' && SEGMENT.test(space ?? '') && SEGMENT.test(id ?? '')) return { tab, item: { space, id }, bad: false }
  return { tab, item: null, bad: true }
}

export function formatRoute({ tab, item }) {
  const base = `#/tab/${encodeURIComponent(tab)}`
  return item ? `${base}/item/${encodeURIComponent(item.space)}/${encodeURIComponent(item.id)}` : base
}

const cleanTrail = (t) =>
  Array.isArray(t)
    ? t.filter((s) => s && SEGMENT.test(s.space ?? '') && SEGMENT.test(s.id ?? '')).slice(-MAX_TRAIL).map((s) => ({ space: s.space, id: s.id }))
    : []

// The router over a window-like object (the real window in the app, a fake in tests).
export function createRouter(win = window) {
  const listeners = new Set()
  const read = () => {
    const st = win.history.state
    return {
      ...parseRoute(win.location.hash),
      depth: Number.isInteger(st?.depth) && st.depth > 0 ? st.depth : 0,
      trail: cleanTrail(st?.trail),
    }
  }
  const notify = () => { const r = read(); listeners.forEach((fn) => fn(r)) }
  // pushState and replaceState do not fire popstate, so the router announces them itself.
  const write = (method, route, trail, depth) => {
    win.history[method]({ depth, trail: cleanTrail(trail) }, '', formatRoute(route))
    notify()
  }
  const router = {
    get: read,
    subscribe(fn) {
      listeners.add(fn)
      const onNav = () => fn(read())
      win.addEventListener('popstate', onNav)
      win.addEventListener('hashchange', onNav)
      return () => { listeners.delete(fn); win.removeEventListener('popstate', onNav); win.removeEventListener('hashchange', onNav) }
    },
    // A new history entry. Opening an item from another item extends the trail with it.
    push(route, trail = []) { write('pushState', route, trail, read().depth + 1) },
    // Rewrite the current entry (a first-load default, a fallback): no entry is added.
    replace(route, trail = read().trail) { write('replaceState', route, trail, read().depth) },
    // Back through browser history, so the in-app button and the browser's agree. An entry
    // opened by a link has nothing behind it in this app: go to the tab's table instead.
    back() {
      const r = read()
      if (r.depth > 0) win.history.back()
      else router.replace({ tab: r.tab, item: null }, [])
    },
    // Go to a breadcrumb: n steps back along the same chain of entries.
    go(steps) {
      const r = read()
      if (steps > 0 && r.depth >= steps) win.history.go(-steps)
      else router.replace({ tab: r.tab, item: null }, [])
    },
  }
  return router
}

// What the Work Items widget needs to follow the URL: the open item, the chain of items
// that led to it, and the moves. `tab` is the tab the widget lives on; `notify` shows a
// notice. Opening pushes an entry, so the browser's Back and the widget's own agree.
export function createNav({ router, route, tab, notify = () => {} }) {
  return {
    item: route.item,
    trail: route.trail,
    open: (space, id) => router.push({ tab, item: { space, id } }, route.item ? [...route.trail, route.item] : []),
    back: () => router.back(),
    go: (steps) => router.go(steps),
    // Leave the item for the table as a new entry (Back returns to the item).
    showTable: () => { if (route.item) router.push({ tab, item: null }, []) },
    // The item cannot be opened: the table, with the reason shown.
    missing: (id, reason) => {
      notify(`${id} could not be opened${reason ? ` (${reason})` : ''}, so the table is shown.`)
      router.replace({ tab, item: null }, [])
    },
  }
}
