import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { DashboardShell } from '../dashboard/DashboardShell'
import type { DashboardValue } from '../dashboard/context'
import { DEMO_MEMBERS, DEMO_TEAM, demoTrack, demoTraces, startDemo } from '../live/demo'
import { createLiveStore } from '../live/store'
import type { RacePlan } from '../strategy/plan'

/** The dashboard on a simulated race: no account, no server; strategy edits stay in this tab. */
export function Demo() {
  const [store] = useState(createLiveStore)
  const demo = useRef<ReturnType<typeof startDemo> | null>(null)
  useEffect(() => {
    const d = startDemo(store)
    demo.current = d
    return () => d.stop()
  }, [store])
  const editStrategy = useCallback((base: number, plan: RacePlan) => demo.current?.editStrategy(base, plan), [])
  const value = useMemo<DashboardValue>(
    () => ({
      store,
      team: { id: DEMO_TEAM.id, role: 'leader' },
      members: DEMO_MEMBERS.map((m) => m.username),
      editStrategy,
      loadTrack: () => Promise.resolve(demoTrack()),
      traces: demoTraces(store),
    }),
    [store, editStrategy],
  )
  return <DashboardShell value={value} actions={<Link className="rounded-lg px-3 py-2 text-sm font-bold text-slate-200 hover:bg-white/10" to="/">Quitter la démo</Link>} />
}
