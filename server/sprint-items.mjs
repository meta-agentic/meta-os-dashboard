// One sprint as a list of its stories: what each is, who works on it, and when it was
// started and completed. By default the active sprint of every space; else the one asked for.
//
// The roster is the one sprint-stats.mjs uses: the items that name the sprint and the items
// it committed, without epics, and without work finished before an open sprint started.
import { sprintMembers } from './backlog-schema.mjs'
import { inWindow } from './delivery.mjs'
import { itemHistory } from './item-history.mjs'
import { STATE } from './readers.mjs'
import { loadBacklog } from './vault-backlog.mjs'

// Not started, whatever the history says: an item can be started and put back.
const WAITING = new Set(['TO DO', 'PLANNED', 'REFINED'])
const isEpic = (s) => (s?.kind ?? '').toLowerCase() === 'epic'

export function sprintRows(space, d, sprint, history = null) {
  const committed = new Set((sprint.committed ?? []).map(String))
  const roster = d.stories.filter((s) => !isEpic(s) && (sprintMembers(s).includes(sprint.id) || committed.has(s.id)))
  return inWindow(sprint, roster).map((s) => ({
    space,
    sprint: sprint.id,
    id: s.id,
    title: s.title,
    status: s.status,
    flowState: STATE[s.status] ?? null,
    storyPoints: s.storyPoints,
    // The claim on the item is who holds it now; without one, who held it last.
    claim: s.claim ?? null,
    lastHolder: s.claim ? null : history?.holders.get(s.id) ?? null,
    started: WAITING.has(s.status) ? null : history?.starts.get(s.id) ?? s.claim?.at ?? null,
    completed: s.completed ?? null,
  }))
}

// `load(entry)` gives a space's backlog, `historyOf(entry)` its history or null: the local
// and the GitHub sources differ only in those two.
export async function sprintItemsFrom(backlogs, wanted, { load, historyOf }) {
  if (!backlogs?.length) return { available: false, reason: 'no backlogs configured' }
  const sprints = []
  const items = []
  const failed = []
  await Promise.all(backlogs.map(async (b) => {
    try {
      const d = await load(b)
      for (const s of d.sprints) sprints.push({ space: b.space, id: s.id, status: s.status, start: s.start ?? null, end: s.end ?? null })
      const shown = d.sprints.filter((s) => (wanted ? s.id === wanted : s.status === 'IN PROGRESS'))
      if (!shown.length) return
      const history = await historyOf(b)
      for (const s of shown) items.push(...sprintRows(b.space, d, s, history))
    } catch (e) {
      failed.push({ space: b.space, reason: e.message })
    }
  }))
  return { available: true, sprint: wanted || null, sprints, items, failed }
}

export const sprintItems = (backlogs, wanted) => sprintItemsFrom(backlogs, wanted, {
  load: loadBacklog,
  historyOf: (b) => (String(b.path).endsWith('.json') ? null : itemHistory(b.path)),
})
