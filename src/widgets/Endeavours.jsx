import React, { useEffect, useState } from 'react'
import { apiGet } from '../api.js'
import Card from './Card.jsx'

// Lasting goals above the epics: each with its milestones and, live, what every milestone
// still needs. Read-only. Endeavours are optional, so a space without them is simply absent.

function Need({ id, need, onOpenItem }) {
  const pct = need?.total ? Math.round((100 * need.done) / need.total) : 0
  return (
    <button className="bar-row drillable" title={need?.title ?? 'not found in the backlog'} disabled={!need}
            onClick={() => onOpenItem?.({ label: id, spaces: [need.space], selectProject: true, open: { id, space: need.space } })}>
      <span className="bar-label">{id} {need?.title}</span>
      {need?.epic
        ? <span className="bar-track"><i style={{ width: `${pct}%`, background: 'var(--accent)' }} /></span>
        : <span />}
      <span className="bar-val">{!need ? 'not found' : need.epic ? `${need.done}/${need.total}` : need.status.toLowerCase()}</span>
    </button>
  )
}

export default function Endeavours({ feed, selected, onOpenItem }) {
  const [got, setGot] = useState(null)
  const [error, setError] = useState(null)
  // `feed` is the polled lanes feed: a new one means the vault may have changed.
  useEffect(() => {
    let live = true
    apiGet('/api/endeavours')
      .then((d) => { if (live) { setGot(d); setError(null) } })
      .catch((e) => { if (live) setError(e.message) })
    return () => { live = false }
  }, [feed])

  if (error && !got) return <Card title="Endeavours" data={{ available: false, reason: error }} />
  if (!got) return <Card title="Endeavours"><div className="dim small">loading…</div></Card>
  const rows = (got.endeavours ?? []).filter((e) => !selected?.size || selected.has(e.space))
  return (
    <Card title="Endeavours" data={got}>
      {!rows.length && <div className="dim small">{got.using ? 'no endeavours yet' : 'no project uses endeavours'}</div>}
      {rows.map((e) => (
        <details key={e.id} className="endeavour" open={e.state === 'active' || e.horizon === 'now'}>
          <summary>
            <span className="mono dim small">{e.id}</span> <strong>{e.title}</strong>{' '}
            <span className="chip">{e.state}</span>{' '}
            {e.horizon && <span className={`chip${e.horizon === 'now' ? ' on' : ''}`}>{e.horizon}</span>}{' '}
            <span className="dim small">{e.milestones.filter((m) => m.reached).length} of {e.milestones.length} milestones reached</span>
          </summary>
          <p className="small">{e.outcome}</p>
          <ol className="endeavour-milestones">
            {e.milestones.map((m) => (
              <li key={m.name}>
                <div><strong>{m.name}</strong> {m.reached && <span className="chip ok">reached {m.reached}</span>}</div>
                <div className="small dim">{m.condition}</div>
                {m.trigger && <div className="small dim">switched on by: {m.trigger}</div>}
                <div className="bars">{m.needs.map((id) => <Need key={id} id={id} need={got.needs?.[id]} onOpenItem={onOpenItem} />)}</div>
              </li>
            ))}
          </ol>
        </details>
      ))}
    </Card>
  )
}
