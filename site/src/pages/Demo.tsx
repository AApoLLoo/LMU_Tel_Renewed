import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { DashboardShell } from '../dashboard/DashboardShell'
import type { DashboardValue } from '../dashboard/context'
import { DEMO_FINISH_S, DEMO_MEMBERS, DEMO_TEAM, demoCircuit, demoRaces, demoTraces, demoTraining, startDemo } from '../live/demo'
import { createLiveStore } from '../live/store'
import type { RacePlan } from '../strategy/plan'

const link = 'rounded-lg px-3 py-2 text-sm font-bold text-fg-1 hover:bg-ink-raised'

/** The dashboard on a simulated race: no account, no server; strategy edits stay in this tab. */
export function Demo() {
  const finish = useSearchParams()[0].has('arrivee')
  return <DemoRace key={String(finish)} finish={finish} />
}

function DemoRace({ finish }: { finish: boolean }) {
  const [store] = useState(createLiveStore)
  const demo = useRef<ReturnType<typeof startDemo> | null>(null)
  useEffect(() => {
    const d = startDemo(store, undefined, finish ? DEMO_FINISH_S : undefined)
    demo.current = d
    return () => d.stop()
  }, [store, finish])
  const editStrategy = useCallback((base: number, plan: RacePlan) => demo.current?.editStrategy(base, plan), [])
  const value = useMemo<DashboardValue>(
    () => ({
      store,
      team: { id: DEMO_TEAM.id, role: 'leader' },
      members: DEMO_MEMBERS.map((m) => m.username),
      editStrategy,
      loadTrack: () => Promise.resolve(demoCircuit()),
      traces: demoTraces(store),
      training: demoTraining(store),
      races: demoRaces(),
    }),
    [store, editStrategy],
  )
  return <DashboardShell value={value} actions={
    <>
      <Link className={link} to={finish ? '/demo' : '/demo?arrivee'}>{finish ? 'Revenir en course' : 'Voir l’arrivée'}</Link>
      <Link className={link} to="/">Quitter la démo</Link>
    </>
  } />
}
