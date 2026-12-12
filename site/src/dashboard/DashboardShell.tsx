// The dashboard frame, shared by a team's live data and the demo: header, tabs, driver column.
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { useLive } from '../live/useLive'
import { usePrefs, type TabId } from '../prefs'
import { Button } from '../ui/Button'
import { Tabs } from '../ui/Tabs'
import { DashboardContext, type DashboardValue } from './context'
import { DriverColumn } from './DriverColumn'
import { Header } from './Header'

// Each view's code loads when its tab is first opened.
const VIEWS: Record<TabId, ReturnType<typeof lazy>> = {
  strategy: lazy(() => import('../views/StrategyView')),
  telemetry: lazy(() => import('../views/TelemetryView')),
  live: lazy(() => import('../views/LiveView')),
  race: lazy(() => import('../views/RaceControlView')),
  map: lazy(() => import('../views/MapView')),
}

const TABS: { id: TabId; label: string }[] = [
  { id: 'strategy', label: 'Stratégie' },
  { id: 'telemetry', label: 'Télémétrie' },
  { id: 'live', label: 'Live' },
  { id: 'race', label: 'Race Ctrl' },
  { id: 'map', label: 'Carte' },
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

export function DashboardShell({ value, actions }: { value: DashboardValue; actions?: ReactNode }) {
  const [prefs, setPrefs] = usePrefs()
  const View = VIEWS[prefs.tab]
  return (
    <DashboardContext.Provider value={value}>
      <div className="flex min-h-screen flex-col text-slate-200">
        <Header
          actions={
            <>
              <Button variant="ghost" className="hidden lg:inline-flex" onClick={() => setPrefs({ wideDriverColumn: !prefs.wideDriverColumn })}>
                Colonne pilote : {prefs.wideDriverColumn ? 'large' : 'étroite'}
              </Button>
              {actions}
            </>
          }
        />
        {/* Small screens: the page scrolls and the tabs come first; large: driver column on the left. */}
        <div className="flex flex-1 flex-col gap-4 p-3 lg:flex-row lg:p-6">
          <main className="flex min-w-0 flex-1 flex-col gap-3">
            <Tabs tabs={TABS} current={prefs.tab} onChange={(tab) => setPrefs({ tab })} />
            <Suspense fallback={<div className="p-4 text-slate-300">Chargement…</div>}>
              <View />
            </Suspense>
          </main>
          <aside data-testid="driver-column" className={`shrink-0 lg:order-first ${prefs.wideDriverColumn ? 'lg:w-96' : 'lg:w-72'}`}>
            <DriverColumn />
          </aside>
        </div>
      </div>
      <Notice value={value} />
    </DashboardContext.Provider>
  )
}
