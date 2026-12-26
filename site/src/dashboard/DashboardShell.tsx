// The dashboard frame, shared by a team's live data and the demo: top bar with the tabs, then the view.
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { isOver } from '../engine/recap'
import { Button } from '../ui/Button'
import { useLive } from '../live/useLive'
import { usePrefs, type TabId } from '../prefs'
import { useFreezePlan } from '../strategy/useFreezePlan'
import { useStintReminder } from '../strategy/useStintReminder'
import { DashboardContext, planHidden, useDashboard, type DashboardValue, type LapPair } from './context'
import { RaceStrip } from '../views/wall/RaceStrip'
import { useSharedWall, WallProvider } from '../views/wall/WallContext'
import { Loading } from '../ui/Loading'
import { Header } from './Header'

// Each view's code loads when its tab is first opened.
const VIEWS: Record<TabId, ReturnType<typeof lazy>> = {
  wall: lazy(() => import('../views/WallView')),
  training: lazy(() => import('../views/TrainingView')),
  stints: lazy(() => import('../views/StintsView')),
  standings: lazy(() => import('../views/StandingsView')),
  analysis: lazy(() => import('../views/AnalysisView')),
  traces: lazy(() => import('../views/TracesView')),
  control: lazy(() => import('../views/ControlView')),
  setup: lazy(() => import('../views/SetupView')),
  recap: lazy(() => import('../views/RecapView')),
}

const TABS: { id: TabId; label: string }[] = [
  { id: 'wall', label: 'Direct' },
  { id: 'training', label: 'Entraînement' },
  { id: 'stints', label: 'Stratégie' },
  { id: 'traces', label: 'Télémétrie' },
  { id: 'standings', label: 'Classement' },
  { id: 'analysis', label: 'Analyse' },
  { id: 'control', label: 'Direction de course' },
  { id: 'setup', label: 'Setup' },
  { id: 'recap', label: 'Résumé' },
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
    <div role="alert" className="rise fixed bottom-4 left-1/2 z-50 flex w-[min(36rem,92vw)] -translate-x-1/2 items-start gap-3 rounded-[14px] border border-flag/50 bg-ink-raised p-4 text-flag shadow-xl">
      <span className="flex-1 text-sm font-bold">{notice.text}</span>
      <button type="button" className="text-flag" aria-label="Fermer" onClick={() => setDismissed(notice.at)}>✕</button>
    </div>
  )
}

/** Freezes each stint's plan as it starts, whichever tab is open. */
function PlanFreezer() {
  const { store, members, editStrategy } = useDashboard()
  useFreezePlan(store, editStrategy, members)
  return null
}

/** Tells me that my stint is coming, whichever tab is open. */
function StintReminder({ me, notify }: { me: string; notify: NonNullable<DashboardValue['notify']> }) {
  const { store, members, editStrategy } = useDashboard()
  useStintReminder({ store, send: editStrategy, members, me, notify })
  return null
}

/** The race band under the header, once a car is running. */
function RaceBand() {
  const { wall, selected, select } = useSharedWall()
  return wall && <RaceStrip wall={wall} selected={selected} onSelect={select} />
}

/** At the flag, the way to the race's summary. */
function FinishBar({ onOpen }: { onOpen: () => void }) {
  const over = useLive(useDashboard().store, (s) => s.field?.session.kind === 'race' && isOver(s.field))
  if (!over) return null
  return (
    <div className="rise mx-4 mt-4 flex items-center justify-between gap-4 overflow-hidden nmfs-panel pr-4">
      <i aria-hidden className="chequer h-14 w-24 shrink-0" />
      <p className="flex-1 font-semibold italic">La course est terminée</p>
      <Button variant="primary" onClick={onOpen}>Voir le résumé</Button>
    </div>
  )
}

export function DashboardShell({ value, actions, banner }: { value: DashboardValue; actions?: ReactNode; banner?: ReactNode }) {
  const [prefs, setPrefs] = usePrefs()
  const [opened, setOpened] = useState<LapPair | null>(null)
  const openTab = useCallback((next: TabId, laps: LapPair | null = null) => {
    setOpened(laps)
    setPrefs({ tab: next })
  }, [setPrefs])
  const shared = useMemo<DashboardValue>(() => ({ ...value, opened, openTab, openLaps: (pair) => openTab('traces', pair) }), [value, opened, openTab])
  const tabs = TABS.filter((t) => (value.tabs?.includes(t.id) ?? true) && !(planHidden(value) && t.id === 'stints'))
  const tab = tabs.some((t) => t.id === prefs.tab) ? prefs.tab : tabs[0]!.id
  const View = VIEWS[tab]
  return (
    <DashboardContext.Provider value={shared}>
      <WallProvider>
        <div className="flex min-h-screen flex-col">
          <Header tabs={tabs} tab={tab} onTab={openTab} actions={actions} />
          {banner}
          {tabs.some((t) => t.id === 'wall') && <RaceBand />}
          {tab !== 'recap' && <FinishBar onOpen={() => openTab('recap')} />}
          <main className="enter flex w-full min-w-0 flex-1 flex-col gap-4 p-4 pb-20">
            <Suspense fallback={<Loading className="p-4" />}>
              <View />
            </Suspense>
          </main>
        </div>
      </WallProvider>
      <Notice value={value} />
      {!value.readOnly && <PlanFreezer />}
      {!value.readOnly && value.me && value.notify && <StintReminder me={value.me} notify={value.notify} />}
    </DashboardContext.Provider>
  )
}
