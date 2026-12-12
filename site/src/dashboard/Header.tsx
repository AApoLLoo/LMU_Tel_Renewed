// Top bar: the team's mark, the tabs, a race summary away from the wall, and the bridge's state.
import type { ReactNode } from 'react'
import { clock } from '../format'
import { strategyInputs } from '../engine/inputs'
import { calculateStrategy } from '../engine/strategyEngine'
import { useSampled } from '../live/useLive'
import { parsePlan } from '../strategy/plan'
import type { TabId } from '../prefs'
import { Tabs, type TabItem } from '../ui/Tabs'
import { ConnectionIndicator } from './ConnectionIndicator'
import { useDashboard } from './context'

/** Remaining time, position and laps to the next stop, kept in view on every tab but the wall. */
function RaceSummary() {
  const { store, members } = useDashboard()
  const state = useSampled(store, 1000)
  const remaining = state.field?.session.remaining_s ?? null
  const me = state.field?.vehicles.find((v) => v.is_player)
  const input = strategyInputs(state, parsePlan(state.strategy.plan), { members })
  const next = input ? calculateStrategy(input).stints.find((s) => s.isNext) : undefined
  const parts = [
    remaining !== null ? clock(remaining) : null,
    me?.position != null ? `P${me.position}` : null,
    next && input ? `arrêt dans ${Math.max(0, next.startLap - input.currentLap)} tours` : null,
  ].filter(Boolean)
  if (!parts.length) return null
  return <span data-testid="race-summary" className="hidden font-mono text-sm font-bold text-slate-200 xl:inline">{parts.join(' · ')}</span>
}

export function Header({ tabs, tab, onTab, actions }: { tabs: TabItem<TabId>[]; tab: TabId; onTab: (t: TabId) => void; actions?: ReactNode }) {
  const { team } = useDashboard()
  return (
    <header className="fbt-panel sticky top-0 z-40 border-b border-white/10">
      <div className="fbt-band" />
      <div className="mx-auto flex min-h-14 max-w-[1600px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2 lg:px-6">
        <h1 className="truncate text-lg font-bold uppercase italic tracking-tight text-white lg:text-xl">{team.id}</h1>
        <Tabs tabs={tabs} current={tab} onChange={onTab} />
        <div className="ml-auto flex flex-wrap items-center gap-4">
          {tab !== 'wall' && <RaceSummary />}
          <ConnectionIndicator />
          {actions}
        </div>
      </div>
    </header>
  )
}
