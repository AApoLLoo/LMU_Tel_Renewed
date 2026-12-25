import { createContext, useContext } from 'react'
import type { LapSummary } from '../api/client'
import type { LiveStore } from '../live/store'
import type { LapUpload, TeamRole } from '../protocol'
import type { RacePlan } from '../strategy/plan'
import type { Circuit } from '../views/map/track'

export interface TraceSession { id: string; kind: string; track: string; started_at_ms: number; laps: number; /** On a friend's screen: one of my own sessions. */ mine?: boolean }

/** Where recorded lap traces come from: the server, or the demo's. */
export interface TraceSource {
  /** The team's sessions, newest first. */
  sessions: () => Promise<TraceSession[]>
  laps: (sessionId: string) => Promise<LapSummary[]>
  lap: (sessionId: string, lap: number) => Promise<LapUpload>
}

export interface DashboardValue {
  store: LiveStore
  team: { id: string; role: TeamRole | null }
  /** Account names of the team's members: the drivers. */
  members: string[]
  /** Stable: the connection's or the demo's. */
  editStrategy: (baseVersion: number, plan: RacePlan) => void
  /** The circuit of a session (the game's, a recorded lap, or the demo's); null when there is none yet. */
  loadTrack?: (sessionId: string) => Promise<Circuit | null>
  traces?: TraceSource
  /** A friend's session: their plan stays with them, and nothing is written. */
  readOnly?: boolean
}

export const DashboardContext = createContext<DashboardValue | null>(null)

export function useDashboard(): DashboardValue {
  const v = useContext(DashboardContext)
  if (!v) throw new Error('useDashboard outside DashboardShell')
  return v
}
