// The live race state of one team, fed by server events. Each slice is replaced, never mutated,
// so a selector reading an untouched slice sees the same object and its component skips a render.
import type {
  Averages, Car, Env, Field, LapRecord, PresenceEntry, SessionSummary, SiteEvent, Stint, StrategyDoc, TeamRole,
} from '../protocol'
import type { WearEntry } from '../engine/tyreWear'

/** Laps of tyre wear kept for the wear rate (more than any stint). */
const WEAR_HISTORY = 200

export type ConnStatus = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'rejected'

export interface LiveState {
  status: ConnStatus
  role: TeamRole | null
  session: SessionSummary | null
  laps: LapRecord[]
  stints: Stint[]
  averages: Averages
  presence: PresenceEntry[]
  activeDriver: string | null
  strategy: StrategyDoc
  car: Car | null
  field: Field | null
  env: Env | null
  /** When the last car, field or env arrived: tells live data from a stale screen. */
  lastDataAt: number | null
  notice: { text: string; at: number } | null
  /** Wear of the four tyres at each new lap of the session, oldest first. */
  wearHistory: WearEntry[]
}

export interface LiveStore {
  getState(): LiveState
  subscribe(listener: () => void): () => void
  apply(e: SiteEvent, nowMs: number): void
  setStatus(s: ConnStatus): void
  setNotice(text: string | null, nowMs: number): void
}

const initial: LiveState = {
  status: 'idle',
  role: null,
  session: null,
  laps: [],
  stints: [],
  averages: { fuel_per_lap: null, ve_per_lap: null, lap_time: null, laps_used: 0 },
  presence: [],
  activeDriver: null,
  strategy: { version: 0, plan: null, edited_by: null },
  car: null,
  field: null,
  env: null,
  lastDataAt: null,
  notice: null,
  wearHistory: [],
}

/** Insert by lap number; a lap number already present is kept as it is. */
function insertLap(laps: LapRecord[], lap: LapRecord): LapRecord[] {
  const at = laps.findIndex((l) => l.lap >= lap.lap)
  if (at === -1) return [...laps, lap]
  if (laps[at]!.lap === lap.lap) return laps
  return [...laps.slice(0, at), lap, ...laps.slice(at)]
}

function reduce(s: LiveState, e: SiteEvent, now: number): LiveState {
  switch (e.t) {
    case 'welcome':
      return { ...s, role: e.role }
    case 'snapshot': {
      const { t: _t, chat: _chat, active_driver, ...rest } = e
      // Connection state (status, role) and the local notice are not server state.
      // Wear is recorded by this page only: keep it across a reconnect to the same session.
      const wearHistory = rest.session?.session_id === s.session?.session_id ? s.wearHistory : []
      return { ...rest, activeDriver: active_driver, status: s.status, role: s.role, notice: s.notice, lastDataAt: null, wearHistory }
    }
    case 'car': {
      const { t: _t, ...car } = e
      const last = s.wearHistory[s.wearHistory.length - 1]
      const wearHistory = car.lap !== null && car.lap !== last?.lap
        ? [...s.wearHistory, { lap: car.lap, wear: [...car.tyres.wear] }].slice(-WEAR_HISTORY)
        : s.wearHistory
      return { ...s, car, lastDataAt: now, wearHistory }
    }
    case 'field': {
      const { t: _t, ...field } = e
      return { ...s, field, lastDataAt: now }
    }
    case 'env': {
      const { t: _t, ...env } = e
      return { ...s, env, lastDataAt: now }
    }
    case 'lap': {
      const { t: _t, ...lap } = e
      const laps = insertLap(s.laps, lap)
      return laps === s.laps ? s : { ...s, laps }
    }
    case 'stints':
      return { ...s, stints: e.stints }
    case 'averages': {
      const { t: _t, ...averages } = e
      return { ...s, averages }
    }
    case 'presence':
      return { ...s, presence: e.drivers }
    case 'active_driver':
      return { ...s, activeDriver: e.name }
    case 'session': {
      const { t: _t, ...session } = e
      const wearHistory = session.session_id === s.session?.session_id ? s.wearHistory : []
      return { ...s, session, wearHistory }
    }
    case 'strategy': {
      const { t: _t, ...strategy } = e
      return { ...s, strategy }
    }
    // Handled by the connection (rejected, strategy_conflict, error) or out of scope (chat).
    default:
      return s
  }
}

export function createLiveStore(): LiveStore {
  let state = initial
  const listeners = new Set<() => void>()
  const set = (next: LiveState) => {
    if (next === state) return
    state = next
    listeners.forEach((l) => l())
  }
  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    apply: (e, nowMs) => set(reduce(state, e, nowMs)),
    setStatus: (status) => set(status === state.status ? state : { ...state, status }),
    setNotice: (text, nowMs) => set({ ...state, notice: text === null ? null : { text, at: nowMs } }),
  }
}
