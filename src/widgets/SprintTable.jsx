import React, { useEffect, useMemo, useState } from 'react'
import { apiGet, isStatic } from '../api.js'
import Card from './Card.jsx'
import { ClaimChip } from './WorkItems.jsx'

// The sprint as a table, one row per story. It opens on the active sprint of every project
// (or of the projects in the filter); any other sprint can be chosen. The server decides
// what belongs to a sprint and where the dates come from (server/sprint-items.mjs).

const FLOW = { todo: 'todo', 'in-progress': 'wip', done: 'done' }
const RANK = { 'in-progress': 0, todo: 1, done: 2 }
const natural = (id) => String(id ?? '').replace(/\d+/g, (n) => n.padStart(8, '0'))
const text = (a, b) => String(a ?? '').localeCompare(String(b ?? ''))
const laneOf = (r) => r.claim?.by ?? r.lastHolder ?? null

// The day of an instant on the viewer's clock; a plain day stays as it is.
const day = (v) => {
  if (!v) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null
    : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const COLS = [
  { k: 'space', label: 'space', w: '4rem', of: (r) => r.space, cmp: text },
  { k: 'id', label: 'story', w: '6rem', of: (r) => natural(r.id), cmp: text },
  { k: 'title', label: 'title', w: 'auto', of: (r) => r.title, cmp: text },
  { k: 'status', label: 'status', w: '7.5rem', of: (r) => `${RANK[r.flowState] ?? 3} ${r.status}`, cmp: text },
  { k: 'lane', label: 'lane', w: '13.5rem', of: laneOf, cmp: text },
  { k: 'sp', label: 'SP', w: '3.2rem', num: true, of: (r) => r.storyPoints, cmp: (a, b) => a - b },
  { k: 'started', label: 'started', w: '6.5rem', of: (r) => (r.started ? Date.parse(r.started) : null), cmp: (a, b) => a - b },
  { k: 'completed', label: 'completed', w: '6.5rem', of: (r) => r.completed, cmp: text },
]

// A value that is not known sorts last in both directions; ties fall back to the id.
function sorted(rows, { k, dir }) {
  const c = COLS.find((x) => x.k === k)
  return [...rows].sort((a, b) => {
    const x = c.of(a), y = c.of(b)
    return (x == null) - (y == null) || (x == null ? 0 : dir * c.cmp(x, y)) || text(natural(a.id), natural(b.id))
  })
}

const Dash = () => <span className="dim">—</span>

function Lane({ row }) {
  if (row.claim) return <ClaimChip claim={row.claim} />
  if (row.lastHolder) return <span className="mono dim small" title={`last held by ${row.lastHolder}`}>{row.lastHolder}</span>
  return <Dash />
}

export default function SprintTable({ feed, selected, onOpenItem }) {
  const [sprint, setSprint] = useState('')
  const [sort, setSort] = useState({ k: 'status', dir: 1 })
  const [got, setGot] = useState(null)
  const [error, setError] = useState(null)

  // `feed` is the polled lanes feed: a new one means the vault may have changed.
  useEffect(() => {
    let live = true
    apiGet(`/api/sprint-items${sprint ? `?sprint=${encodeURIComponent(sprint)}` : ''}`)
      .then((d) => { if (live) { setGot(d); setError(null) } })
      .catch((e) => { if (live) setError(e.message) })
    return () => { live = false }
  }, [sprint, feed])

  const inScope = (space) => !selected?.size || selected.has(space)
  const sprints = useMemo(() => (got?.sprints ?? [])
    .filter((s) => inScope(s.space))
    .sort((a, b) => text(a.space, b.space) || text(natural(b.id), natural(a.id))), [got, selected])
  // Until the chosen sprint has arrived, the rows on hand belong to the previous choice.
  const current = got && (got.sprint ?? '') === sprint
  const rows = useMemo(() => sorted((got?.items ?? []).filter((r) => inScope(r.space)), sort), [got, selected, sort])

  // The filter can hide the project of the chosen sprint: go back to the active ones.
  useEffect(() => {
    if (sprint && sprints.length && !sprints.some((s) => s.id === sprint)) setSprint('')
  }, [sprint, sprints])

  if (error && !got) return <Card title="Sprint Table" data={{ available: false, reason: error }} />
  if (!got) return <Card title="Sprint Table"><div className="dim small">loading…</div></Card>

  const shown = sprints.filter((s) => (sprint ? s.id === sprint : s.status === 'IN PROGRESS'))
  const done = rows.filter((r) => r.flowState === 'done')
  const points = (list) => list.reduce((n, r) => n + (r.storyPoints ?? 0), 0)
  const unpointed = rows.filter((r) => r.storyPoints == null).length
  const spaces = [...new Set(sprints.map((s) => s.space))]

  return (
    <Card title="Sprint Table" data={got}>
      <div className="burn-head st-head">
        <span className="dim small">
          {shown.length === 1 ? `${shown[0].id} · ${shown[0].start ?? '—'} → ${shown[0].end ?? '—'} · ` : ''}
          {done.length} of {rows.length} stories done · {points(done)} of {points(rows)} SP
          {unpointed ? ` · ${unpointed} without points` : ''}
        </span>
        {!isStatic && (
          <select className="st-pick" aria-label="Sprint" value={sprint} onChange={(e) => setSprint(e.target.value)}>
            <option value="">active sprints</option>
            {spaces.map((sp) => (
              <optgroup key={sp} label={sp.toUpperCase()}>
                {sprints.filter((s) => s.space === sp).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id}{s.status === 'IN PROGRESS' ? ' · active' : s.status === 'PLANNED' ? ' · planned' : ''}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        )}
      </div>
      {error && <div className="degraded">not refreshed — {error}</div>}
      {(got.failed ?? []).filter((f) => inScope(f.space)).map((f) => (
        <div key={f.space} className="degraded">{f.space}: {f.reason}</div>
      ))}
      {!rows.length ? (
        <div className="dim small">{shown.length ? 'no stories in this sprint' : 'no active sprint — choose one from the list'}</div>
      ) : (
        <div className="wi-scroll" aria-busy={!current}>
          <table className="wi-table st-table">
            <colgroup>{COLS.map((c) => <col key={c.k} style={{ width: c.w }} />)}</colgroup>
            <thead>
              <tr>
                {COLS.map((c) => (
                  <th key={c.k} className={c.num ? 'num' : ''} aria-sort={sort.k === c.k ? (sort.dir > 0 ? 'ascending' : 'descending') : undefined}>
                    <button
                      type="button"
                      className={'wi-sort' + (sort.k === c.k ? ' on' : '')}
                      onClick={() => setSort((s) => ({ k: c.k, dir: s.k === c.k ? -s.dir : 1 }))}
                    >
                      {c.label}{sort.k === c.k && <span className="wi-arrow">{sort.dir > 0 ? '▲' : '▼'}</span>}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const open = () => onOpenItem?.({ label: r.id, spaces: [r.space], selectProject: true, open: { id: r.id, space: r.space } })
                return (
                  <tr
                    key={`${r.sprint} ${r.id}`}
                    className="wi-row"
                    tabIndex={0}
                    onClick={open}
                    onKeyDown={(e) => { if (e.key === 'Enter') open() }}
                  >
                    <td className="dim small">{r.space.toUpperCase()}</td>
                    <td className="mono wi-id">{r.id}</td>
                    <td className="wi-title" title={r.title}>{r.title}</td>
                    <td><span className={`wi-pill ${FLOW[r.flowState] ?? 'none'}`}>{r.status.toLowerCase() || '—'}</span></td>
                    <td className="st-lane"><Lane row={r} /></td>
                    <td className="num">{r.storyPoints ?? <Dash />}</td>
                    <td className="mono small" title={r.started ?? 'not started, or no start on record'}>{day(r.started) ?? <Dash />}</td>
                    <td className="mono small">{day(r.completed) ?? <Dash />}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
