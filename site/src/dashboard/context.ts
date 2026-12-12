import { createContext, useContext } from 'react'
import type { LiveStore } from '../live/store'
import type { TeamRole } from '../protocol'
import type { RacePlan } from '../strategy/plan'
import type { Point } from '../views/map/track'

export interface DashboardValue {
  store: LiveStore
  team: { id: string; carCategory: string; role: TeamRole | null }
  /** Account names of the team's members: the drivers. */
  members: string[]
  /** Stable: the connection's or the demo's. */
  editStrategy: (baseVersion: number, plan: RacePlan) => void
  /** The circuit outline for a session (a recorded lap, or the demo's); null when there is none yet. */
  loadTrack?: (sessionId: string) => Promise<Point[] | null>
}

export const DashboardContext = createContext<DashboardValue | null>(null)

export function useDashboard(): DashboardValue {
  const v = useContext(DashboardContext)
  if (!v) throw new Error('useDashboard outside DashboardShell')
  return v
}
