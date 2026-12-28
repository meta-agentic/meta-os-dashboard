// Endeavours: the lasting goals a space may put above its epics. Optional: a space has them
// only when its _backlog-meta.yaml names their folder (`aspects: { roadmap: <folder> }`).
// The endeavour's own file lists the epics and items it needs, under the milestone they
// reach; what is shown about those is read from the items at the same moment, never stored.
import fs from 'node:fs/promises'
import path from 'node:path'
import matter from 'gray-matter'

const TIERS = ['raw', 'wiki', 'output']
const HORIZON = { now: 0, next: 1, later: 2 }
const STATE = { active: 0, proposed: 1, parked: 2, achieved: 3, dropped: 4 }
const GONE = new Set(['NO GO', 'SUPERSEDED']) // not work any more, so not counted
const isDocument = (b) => typeof b.path === 'string' && b.path.endsWith('.json')
const str = (v) => (v == null ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v))
const list = (v) => (Array.isArray(v) ? v : [])

const mdIn = async (dir) => {
  try {
    return (await fs.readdir(dir)).filter((f) => f.endsWith('.md') && f !== '_index.md').sort().map((f) => path.join(dir, f))
  } catch {
    return []
  }
}
// The options object turns off gray-matter's cache, which returns empty data for a broken file.
const data = (text) => { try { return matter(text, {}).data } catch { return null } }

async function folderOf(entry) {
  try {
    const meta = data(`---\n${await fs.readFile(path.join(entry.path, '_backlog-meta.yaml'), 'utf8')}\n---\n`)
    const folder = str(meta?.aspects?.roadmap)
    return /^[A-Za-z0-9_-]+$/.test(folder) ? folder : null
  } catch {
    return null
  }
}

export function shape(space, d) {
  return {
    space, id: str(d.id), title: str(d.title), outcome: str(d.outcome).trim(), state: str(d.state), horizon: str(d.horizon) || null,
    milestones: list(d.milestones).map((m) => ({
      name: str(m?.name), condition: str(m?.condition).trim(), trigger: str(m?.trigger) || null,
      reached: str(m?.reached) || null, needs: list(m?.needs).map(String),
    })),
  }
}

export const inOrder = (rows) => [...rows].sort((a, b) =>
  a.space.localeCompare(b.space) || (STATE[a.state] ?? 9) - (STATE[b.state] ?? 9)
  || (HORIZON[a.horizon] ?? 3) - (HORIZON[b.horizon] ?? 3) || a.id.localeCompare(b.id, 'en', { numeric: true }))

// id → { status, title, done, total }; done and total only for an epic, from its live items.
// An umbrella epic counts the items below its epics, not the epics themselves.
async function live(entries, wanted) {
  const found = {}, all = new Map(), below = new Map()
  if (!wanted.size) return found
  for (const e of entries) {
    const files = (await Promise.all(TIERS.map((t) => mdIn(path.join(e.path, t))))).flat()
    await Promise.all(files.map(async (f) => {
      const d = data(await fs.readFile(f, 'utf8').catch(() => ''))
      if (!d?.id) return
      const id = str(d.id), parent = str(d.epic)
      all.set(id, { space: e.space, status: str(d.status).toUpperCase(), title: str(d.title), epic: d.kind === 'epic' })
      if (parent) below.set(parent, [...(below.get(parent) ?? []), id])
    }))
  }
  const count = (epic) => {
    const seen = new Set([epic]), todo = [epic]
    let done = 0, total = 0
    while (todo.length) {
      for (const id of below.get(todo.pop()) ?? []) {
        const x = all.get(id)
        if (seen.has(id) || GONE.has(x.status)) continue
        seen.add(id)
        if (x.epic) todo.push(id)
        else { total += 1; if (x.status === 'DONE') done += 1 }
      }
    }
    return { done, total }
  }
  for (const id of wanted) if (all.has(id)) found[id] = { ...all.get(id), ...(all.get(id).epic ? count(id) : {}) }
  return found
}

export async function endeavours(backlogs) {
  const entries = (backlogs ?? []).filter((b) => b.space && b.path && !isDocument(b))
  const rows = []
  let using = 0
  for (const e of entries) {
    const folder = await folderOf(e)
    if (!folder) continue
    using += 1
    for (const t of TIERS) {
      for (const f of await mdIn(path.join(e.path, folder, t))) {
        const d = data(await fs.readFile(f, 'utf8').catch(() => ''))
        if (d?.kind === 'endeavour') rows.push(shape(e.space, d))
      }
    }
  }
  const needs = await live(entries, new Set(rows.flatMap((r) => r.milestones.flatMap((m) => m.needs))))
  return { available: true, using, endeavours: inOrder(rows), needs }
}
