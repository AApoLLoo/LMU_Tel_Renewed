import { createContext, useContext } from 'react'
import type { LapSummary } from '../api/client'
import type { LiveStore } from '../live/store'
import type { DrivenRun, GameSetups, GhostList, LapUpload, PracticeTest, RaceRecord, Seal, SealedPlan, SeasonSession, Storage, TeamRole, Training } from '../protocol'
import type { TabId } from '../prefs'
import type { RacePlan } from '../strategy/plan'
import type { Circuit } from '../views/map/track'

export interface TraceSession { id: string; kind: string; track: string; started_at_ms: number; laps: number; /** During a visit: one of my own sessions. */ mine?: boolean }

/** Where recorded lap traces come from: the server, or the demo's. */
export interface TraceSource {
  /** The team's sessions, newest first. */
  sessions: () => Promise<TraceSession[]>
  laps: (sessionId: string) => Promise<LapSummary[]>
  lap: (sessionId: string, lap: number) => Promise<LapUpload>
}

/** Practice: the runs of a session, what is said of them, and the tests planned. */
export interface TrainingSource {
  load: (sessionId: string) => Promise<Training>
  /** Names or notes a run, by the lap that starts it. */
  say: (sessionId: string, firstLap: number, said: { name?: string; note?: string }) => Promise<unknown>
  tests: () => Promise<PracticeTest[]>
  /** Each change answers with the whole list. */
  addTest: (t: Pick<PracticeTest, 'goal' | 'name' | 'laps'>) => Promise<PracticeTest[]>
  setTest: (id: number, state: PracticeTest['state']) => Promise<PracticeTest[]>
  removeTest: (id: number) => Promise<PracticeTest[]>
}

export interface SavedStrategy {
  name: string
  /** Null: no circuit was known when it was saved. */
  track: string | null
  saved_at_ms: number
  /** The others of my Paddock see it. */
  shared?: boolean
  /** As it was written: read with parsePlan. */
  plan: unknown
}

/** `from`: the friend who shares it. */
export type FriendStrategy = SavedStrategy & { from: string }

/** The strategies kept on this PC. Every answer is the whole list, the latest first. */
export interface SavedSource {
  list: () => Promise<SavedStrategy[]>
  /** Takes the place of the one with the same name. */
  save: (s: Pick<SavedStrategy, 'name' | 'track' | 'plan'>) => Promise<SavedStrategy[]>
  remove: (name: string) => Promise<SavedStrategy[]>
  share?: (name: string, shared: boolean) => Promise<SavedStrategy[]>
  /** What the others of my Paddock share; null when I am in none. */
  friends?: () => Promise<FriendStrategy[] | null>
}

/** The plan of a race that nobody else reads before the flag. */
export interface SealSource {
  /** Of my last race with one. */
  load: () => Promise<Seal | null>
  /** `lap`: how many are done by now. */
  seal: (sessionId: string, lap: number, plan: SealedPlan) => Promise<unknown>
  open: (sessionId: string) => Promise<unknown>
}

/** The races kept, to tell them again. */
export interface RaceSource {
  /** Every session of the space, with how it ended. */
  season: () => Promise<SeasonSession[]>
  load: (sessionId: string) => Promise<RaceRecord>
}

/** What the sessions weigh. Every answer is the whole of it. */
export interface StorageSource {
  read: () => Promise<Storage>
  /** Of the sessions begun before, only the best lap keeps its trace. */
  trim: (beforeMs: number) => Promise<Storage>
  remove: (sessionId: string) => Promise<Storage>
}

/** A file of the game with some notches changed. */
export interface NewSetup { base: string; track: string; name: string; notches: Record<string, number> }
/** The setups of the game on this PC. */
export interface GameSource {
  /** Null when the game is not found. */
  read: () => Promise<GameSetups | null>
  /** Always a new file; answers its name. */
  make: (s: NewSetup) => Promise<{ name: string }>
}

export interface LapRef { session: string; lap: number }
/** Two laps to look at in Telemetry. */
export interface LapPair { lap: LapRef; reference: LapRef }

export interface DashboardValue {
  store: LiveStore
  team: { id: string; role: TeamRole | null }
  /** Account names of the team's members: the drivers. */
  members: string[]
  /** Mine, when I am one of them. */
  me?: string
  /** In the app only: shows a line outside the page, in Windows. */
  notify?: (title: string, text: string) => void
  /** Stable: the connection's or the demo's. */
  editStrategy: (baseVersion: number, plan: RacePlan) => void
  /** False when it could not be sent. */
  sendChat?: (text: string) => boolean
  /** The circuit of a session (the game's, a recorded lap, or the demo's); null when there is none yet. */
  loadTrack?: (sessionId: string) => Promise<Circuit | null>
  traces?: TraceSource
  training?: TrainingSource
  /** Every run of the space; a visitor has none of it. */
  driven?: () => Promise<DrivenRun[]>
  /** A visitor has none of it. */
  races?: RaceSource
  /** In the app only, like the Paddock they are left in. */
  ghosts?: () => Promise<GhostList>
  /** Alone only: a team race is on several PCs. */
  storage?: StorageSource
  /** In the app only: a browser elsewhere has no file of this PC. */
  saved?: SavedSource
  game?: GameSource
  /** In the app only: writes in the downloads of this PC and answers the file's name. */
  keepFile?: (name: string, data: Blob) => Promise<string>
  /** In the app only, like the Paddock that reads them. */
  seals?: SealSource
  openTab?: (tab: TabId) => void
  /** From another tab: shows two laps in Telemetry. */
  openLaps?: (pair: LapPair) => void
  /** The two laps Telemetry was opened on. */
  opened?: LapPair | null
  /** A visit: their plan stays with them, and nothing is written. */
  readOnly?: boolean
  /** A visit that was asked to help: their plan is shown, and can be changed. */
  engineer?: boolean
  /** Those that have something to show; all of them when absent. */
  tabs?: TabId[]
}

export const planHidden = (v: DashboardValue) => v.readOnly === true && !v.engineer

export const DashboardContext = createContext<DashboardValue | null>(null)

export function useDashboard(): DashboardValue {
  const v = useContext(DashboardContext)
  if (!v) throw new Error('useDashboard outside DashboardShell')
  return v
}
