// The live race state of one team, fed by server events. Each slice is replaced, never mutated,
// so a selector reading an untouched slice sees the same object and its component skips a render.
import type {
  FieldHistory, FieldLap,
  Averages, Car, Caution, ChatLine, Env, Field, LapRecord, PresenceEntry, SessionSummary, SiteEvent, Stint, StrategyDoc, TeamRole,
} from '../protocol'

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
  /** The last lines, oldest first; null until the server has said. */
  chat: ChatLine[] | null
  car: Car | null
  field: Field | null
  env: Env | null
  /** Every car's laps and stops this session, kept by the server. */
  fieldHistory: FieldHistory
  /** The yellows of the session when the server last told them; null from an older garage, which does not. */
  cautions: Caution[] | null
  /** The last run out of the pits announced since this page is connected: the training page then reads the session again. */
  lastRun: { session_id: string; first_lap: number } | null
  /** When the last car or field arrived: tells live data from a stale screen. */
  lastDataAt: number | null
  notice: { text: string; at: number } | null
}

export interface LiveStore {
  getState(): LiveState
  subscribe(listener: () => void): () => void
  apply(e: SiteEvent, nowMs: number): void
  setStatus(s: ConnStatus): void
  setNotice(text: string | null, nowMs: number): void
}

/** As many as the server keeps. */
const CHAT_KEPT = 100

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
  chat: null,
  car: null,
  field: null,
  env: null,
  fieldHistory: { laps: [], stops: [] },
  cautions: null,
  lastRun: null,
  lastDataAt: null,
  notice: null,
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
      const { t: _t, active_driver, field_history, ...rest } = e
      // Connection state (status, role) and the local notice are not server state.
      return { ...rest, activeDriver: active_driver, fieldHistory: field_history ?? { laps: [], stops: [] }, cautions: e.cautions ?? null, status: s.status, role: s.role, notice: s.notice, lastRun: null, lastDataAt: null }
    }
    case 'car': {
      const { t: _t, ...car } = e
      return { ...s, car, lastDataAt: now }
    }
    case 'field': {
      const { t: _t, ...field } = e
      return { ...s, field, lastDataAt: now }
    }
    case 'env': {
      const { t: _t, ...env } = e
      return { ...s, env }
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
      // The previous session's laps are not this one's, and their numbers would hide the new ones.
      return { ...s, session, laps: [], fieldHistory: { laps: [], stops: [] }, cautions: [] }
    }
    case 'field_lap': {
      const { t: _t, ...l } = e
      const h = s.fieldHistory
      if (h.laps.some((x) => x.vehicle_id === l.vehicle_id && x.vehicle === l.vehicle && x.lap === l.lap)) return s
      return { ...s, fieldHistory: { ...h, laps: [...h.laps, l] } }
    }
    case 'field_history': {
      const h = s.fieldHistory
      const key = (l: FieldLap) => `${l.vehicle_id}:${l.lap}:${l.vehicle}`
      const known = new Set(h.laps.map(key))
      const laps = [...h.laps, ...e.laps.filter((l) => !known.has(key(l)))].sort((a, b) => a.lap - b.lap || a.vehicle_id - b.vehicle_id)
      return { ...s, fieldHistory: { ...h, laps } }
    }
    case 'field_stop': {
      const { t: _t, ...st } = e
      const h = s.fieldHistory
      const same = (x: typeof st) => x.vehicle_id === st.vehicle_id && x.vehicle === st.vehicle && x.lap === st.lap && x.pit_in_s === st.pit_in_s
      if (h.stops.some(same)) return s
      return { ...s, fieldHistory: { ...h, stops: [...h.stops, st] } }
    }
    case 'run_started':
      return { ...s, lastRun: { session_id: e.session_id, first_lap: e.first_lap } }
    case 'strategy': {
      const { t: _t, ...strategy } = e
      return { ...s, strategy }
    }
    case 'chat': {
      const { t: _t, ...line } = e
      return { ...s, chat: [...(s.chat ?? []), line].slice(-CHAT_KEPT) }
    }
    // Handled by the connection: rejected, strategy_conflict, error.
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
