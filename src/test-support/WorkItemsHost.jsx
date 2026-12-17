// Stands in for App in the Work Items component tests: the same router, the same nav, and
// the same one history entry App pushes when a preset names an item to open.
import React, { useEffect, useMemo, useState } from 'react'
import WorkItems from '../widgets/WorkItems.jsx'
import { createRouter, createNav } from '../route.js'

const TAB = 'backlog'

export default function WorkItemsHost(props) {
  const router = useMemo(() => {
    window.history.replaceState(null, '', globalThis.__startHash ?? `#/tab/${TAB}`)
    return createRouter(window)
  }, [])
  const [route, setRoute] = useState(router.get)
  const [notice, setNotice] = useState(null)
  useEffect(() => router.subscribe(setRoute), [router])
  useEffect(() => {
    const o = props.focus?.open
    if (o) router.push({ tab: TAB, item: { space: o.space, id: o.id } }, [])
  }, [props.focus?.n])
  return (
    <>
      {notice && <div className="host-notice">{notice}</div>}
      <WorkItems {...props} nav={createNav({ router, route, tab: TAB, notify: setNotice })} />
    </>
  )
}
