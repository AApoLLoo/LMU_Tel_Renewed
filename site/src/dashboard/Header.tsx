// Top bar: the site's name, the team, the tabs and the bridge's state.
import type { ReactNode } from 'react'
import type { TabId } from '../prefs'
import { Tabs, type TabItem } from '../ui/Tabs'
import { ConnectionIndicator } from './ConnectionIndicator'
import { useDashboard } from './context'

export function Header({ tabs, tab, onTab, actions }: { tabs: TabItem<TabId>[]; tab: TabId; onTab: (t: TabId) => void; actions?: ReactNode }) {
  const { team } = useDashboard()
  return (
    <header className="sticky top-0 z-40 flex min-h-14 flex-wrap items-center gap-x-4 bg-ink-bg px-4 lg:gap-x-6">
      <h1 className="flex min-w-0 items-center gap-3 text-lg font-semibold italic">
        <img src="/logo.png" alt="" width={32} height={32} className="size-8 shrink-0" />
        <span title="NoMoreFerrariStrat">NMFS</span>
        <span className="truncate text-fg-2">{team.id}</span>
      </h1>
      <Tabs tabs={tabs} current={tab} onChange={onTab} />
      <div className="ml-auto flex items-center gap-2 lg:gap-4">
        <ConnectionIndicator />
        {actions}
      </div>
    </header>
  )
}
