// The dashboard frame, shared by a team's live data and the demo: top bar with the tabs, then the view.
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { useLive } from '../live/useLive'
import { usePrefs, type TabId } from '../prefs'
import { useFreezePlan } from '../strategy/useFreezePlan'
import { DashboardContext, useDashboard, type DashboardValue } from './context'
import { RaceStrip } from '../views/wall/RaceStrip'
import { useSharedWall, WallProvider } from '../views/wall/WallContext'
import { Header } from './Header'

// Each view's code loads when its tab is first opened.
const VIEWS: Record<TabId, ReturnType<typeof lazy>> = {
  wall: lazy(() => import('../views/WallView')),
  stints: lazy(() => import('../views/StintsView')),
  standings: lazy(() => import('../views/StandingsView')),
  analysis: lazy(() => import('../views/AnalysisView')),
  traces: lazy(() => import('../views/TracesView')),
  control: lazy(() => import('../views/ControlView')),
}

const TABS: { id: TabId; label: string }[] = [
  { id: 'wall', label: 'Direct' },
  { id: 'stints', label: 'Stratégie' },
  { id: 'traces', label: 'Télémétrie' },
  { id: 'standings', label: 'Classement' },
  { id: 'analysis', label: 'Analyse' },
  { id: 'control', label: 'Direction de course' },
]

const NOTICE_MS = 8000

function Notice({ value }: { value: DashboardValue }) {
  const notice = useLive(value.store, (s) => s.notice)
  const [dismissed, setDismissed] = useState<number | null>(null)
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setDismissed(notice.at), NOTICE_MS)
    return () => clearTimeout(t)
  }, [notice])
  if (!notice || notice.at === dismissed) return null
  return (
    <div role="alert" className="fixed bottom-4 left-1/2 z-50 flex w-[min(36rem,92vw)] -translate-x-1/2 items-start gap-3 rounded-xl border border-amber-500/50 bg-amber-950/95 p-4 text-amber-100 shadow-xl">
      <span className="flex-1 text-sm font-bold">{notice.text}</span>
      <button type="button" className="text-amber-200" aria-label="Fermer" onClick={() => setDismissed(notice.at)}>✕</button>
    </div>
  )
}

/** Freezes each stint's plan as it starts, whichever tab is open. */
function PlanFreezer() {
  const { store, members, editStrategy } = useDashboard()
  useFreezePlan(store, editStrategy, members)
  return null
}

/** The race band under the header, once a car is running. */
function RaceBand() {
  const { wall, selected, select } = useSharedWall()
  return wall && <RaceStrip wall={wall} selected={selected} onSelect={select} />
}

export function DashboardShell({ value, actions }: { value: DashboardValue; actions?: ReactNode }) {
  const [prefs, setPrefs] = usePrefs()
  const View = VIEWS[prefs.tab]
  return (
    <DashboardContext.Provider value={value}>
      <WallProvider>
        <div className="flex min-h-screen flex-col">
          <Header tabs={TABS} tab={prefs.tab} onTab={(tab) => setPrefs({ tab })} actions={actions} />
          <RaceBand />
          <main className="flex w-full min-w-0 flex-1 flex-col gap-4 p-4">
            <Suspense fallback={<div className="p-4 text-fg-2">Chargement…</div>}>
              <View />
            </Suspense>
          </main>
        </div>
      </WallProvider>
      <Notice value={value} />
      <PlanFreezer />
    </DashboardContext.Provider>
  )
}
