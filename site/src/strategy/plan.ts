// The team's shared race plan. The server stores it as opaque JSON; its shape belongs to the site.
// Reading it never throws: a missing or ill-typed field takes its default.
import type { Away } from '../engine/availability'

export interface StintConfig {
  /** Account name. */
  driver?: string
  tyres?: string
  fuel?: number | 'FULL'
  laps?: number
  repaired?: boolean
  /** On rain tyres. */
  wet?: boolean
}

export interface RaceSettings {
  duration_h: number
  tank_l: number
  fuel_per_lap: number
  /** Virtual energy per lap, in %. */
  ve_per_lap: number
  pit_time_s: number
  /** 0 = no limit. */
  drive_min_s: number
  drive_max_s: number
  /** Used until the bridge has measured them. */
  lap_time_s: number
  tyre_deg_s: number
  lane_s: number
  /** Seconds a lap loses for each percent of fuel saved: a guess the team sets, never measured. */
  save_cost_s: number
  /** Time of day on track at the start. */
  start_tod_s: number
}

/** What the plan expected of a stint when it started: the reference its actual run is judged against. */
export interface FrozenStint {
  driver: string
  laps: number
  lapTime: number
  fuelPerLap: number
  /** Virtual energy per lap, in %; 0 without it. */
  vePerLap: number
  /** The stop that ends the stint, as planned; null when its time was unknown. */
  stopS: number | null
}

/** Another way to run the race, kept beside the plan the team follows. */
export interface Scenario {
  id: string
  name: string
  /** Keyed by stint index. */
  stints: Record<string, StintConfig>
  save_pct: number
}

/** What practice measured, to prepare a race before anyone drives it. */
export interface Measured {
  track: string
  /** '' when the session did not say it. */
  vehicle: string
  /** Clean laps it comes from. */
  laps: number
  /** On new tyres. */
  lap_time_s: number
  /** Null: too few laps in a row to see it, the setting stays. */
  tyre_deg_s: number | null
  fuel_per_lap: number
  /** Virtual energy per lap, in %; 0 without it. */
  ve_per_lap: number
}

/** Scenarios are part of the plan sent at each edit: a handful is enough. */
export const MAX_SCENARIOS = 6

export interface RacePlan {
  schema: 1
  race: RaceSettings
  drivers: Record<string, { color: string }>
  /** Keyed by stint index. */
  stints: Record<string, StintConfig>
  /** Keyed by stint index. */
  notes: Record<string, string>
  /** Frozen stints of one session, keyed by stint index; another session starts over. */
  frozen: { session: string; stints: Record<string, FrozenStint> }
  scenarios: Scenario[]
  /** Consumption the followed plan needs; null when it asks for no saving. */
  target: { fuel_per_lap: number; ve_per_lap: number } | null
  measured: Measured | null
  /** When each driver cannot drive, by account name. */
  away: Record<string, Away[]>
  /** The real time of the start, before the race; null when nobody said it. */
  start_at_ms: number | null
}

export const DEFAULT_PLAN: RacePlan = {
  schema: 1,
  race: { duration_h: 24, tank_l: 90, fuel_per_lap: 3.0, ve_per_lap: 0, pit_time_s: 60, drive_min_s: 0, drive_max_s: 0, lap_time_s: 210, tyre_deg_s: 0.05, lane_s: 28, save_cost_s: 0.1, start_tod_s: 16 * 3600 },
  drivers: {},
  stints: {},
  notes: {},
  frozen: { session: '', stints: {} },
  scenarios: [],
  target: null,
  measured: null,
  away: {},
  start_at_ms: null,
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Keeps the entries of `raw` that `parse` accepts. */
function record<T>(raw: unknown, parse: (v: unknown) => T | undefined): Record<string, T> {
  const out: Record<string, T> = {}
  if (!isObj(raw)) return out
  for (const [k, v] of Object.entries(raw)) {
    const parsed = parse(v)
    if (parsed !== undefined) out[k] = parsed
  }
  return out
}

function parseStint(v: unknown): StintConfig | undefined {
  if (!isObj(v)) return undefined
  const s: StintConfig = {}
  if (typeof v.driver === 'string') s.driver = v.driver
  if (typeof v.tyres === 'string') s.tyres = v.tyres
  if (num(v.fuel) || v.fuel === 'FULL') s.fuel = v.fuel
  if (num(v.laps)) s.laps = v.laps
  if (typeof v.repaired === 'boolean') s.repaired = v.repaired
  if (v.wet === true) s.wet = true
  return s
}

function parseFrozen(v: unknown): FrozenStint | undefined {
  if (!isObj(v) || typeof v.driver !== 'string' || !num(v.laps) || !num(v.lapTime) || !num(v.fuelPerLap) || !num(v.vePerLap)) return undefined
  if (v.stopS !== null && !num(v.stopS)) return undefined
  return { driver: v.driver, laps: v.laps, lapTime: v.lapTime, fuelPerLap: v.fuelPerLap, vePerLap: v.vePerLap, stopS: v.stopS }
}

function parseScenarios(v: unknown): Scenario[] {
  const out: Scenario[] = []
  for (const s of Array.isArray(v) ? (v as unknown[]) : []) {
    if (!isObj(s) || typeof s.id !== 'string' || typeof s.name !== 'string' || out.some((x) => x.id === s.id)) continue
    out.push({ id: s.id, name: s.name, stints: record(s.stints, parseStint), save_pct: num(s.save_pct) ? s.save_pct : 0 })
  }
  return out.slice(0, MAX_SCENARIOS)
}

const minute = (v: unknown) => num(v) && Number.isInteger(v) && v >= 0 && v < 1440
const parseAway = (v: unknown): Away[] | undefined =>
  (Array.isArray(v) ? (v as unknown[]).filter((r): r is Away => Array.isArray(r) && r.length === 2 && r.every(minute)) : undefined)

function parseMeasured(v: unknown): Measured | null {
  if (!isObj(v) || typeof v.track !== 'string' || typeof v.vehicle !== 'string' || !num(v.laps) || !num(v.lap_time_s) || !num(v.fuel_per_lap) || !num(v.ve_per_lap)) return null
  if (v.lap_time_s <= 0 || v.fuel_per_lap <= 0) return null
  return { track: v.track, vehicle: v.vehicle, laps: v.laps, lap_time_s: v.lap_time_s, tyre_deg_s: num(v.tyre_deg_s) ? v.tyre_deg_s : null, fuel_per_lap: v.fuel_per_lap, ve_per_lap: v.ve_per_lap }
}

export function parsePlan(raw: unknown): RacePlan {
  const p = isObj(raw) ? raw : {}
  const r = isObj(p.race) ? p.race : {}
  const target = isObj(p.target) ? p.target : {}
  const race = { ...DEFAULT_PLAN.race }
  for (const k of Object.keys(race) as (keyof RaceSettings)[]) {
    const v = r[k]
    if (num(v)) race[k] = v
  }
  return {
    schema: 1,
    race,
    drivers: record(p.drivers, (v) => (isObj(v) && typeof v.color === 'string' ? { color: v.color } : undefined)),
    stints: record(p.stints, parseStint),
    notes: record(p.notes, (v) => (typeof v === 'string' ? v : undefined)),
    frozen: isObj(p.frozen) && typeof p.frozen.session === 'string'
      ? { session: p.frozen.session, stints: record(p.frozen.stints, parseFrozen) }
      : { session: '', stints: {} },
    scenarios: parseScenarios(p.scenarios),
    target: num(target.fuel_per_lap) && num(target.ve_per_lap) ? { fuel_per_lap: target.fuel_per_lap, ve_per_lap: target.ve_per_lap } : null,
    measured: parseMeasured(p.measured),
    away: record(p.away, parseAway),
    start_at_ms: num(p.start_at_ms) ? p.start_at_ms : null,
  }
}

export const setRace = (plan: RacePlan, patch: Partial<RaceSettings>): RacePlan => ({ ...plan, race: { ...plan.race, ...patch } })

export const setStint = (plan: RacePlan, index: number, patch: Partial<StintConfig>): RacePlan => ({
  ...plan,
  stints: { ...plan.stints, [index]: { ...plan.stints[index], ...patch } },
})

/** Ends the stint being driven on the current lap: the car boxes this lap. */
export const boxThisLap = (plan: RacePlan, current: { id: number; ranLaps: number }): RacePlan =>
  setStint(plan, current.id, { laps: current.ranLaps + 1 })

/** Longer or shorter by `delta` laps; never shorter than the lap being driven. */
export const nudgeLaps = (plan: RacePlan, s: { id: number; ranLaps: number; lapsCount: number }, delta: number): RacePlan =>
  setStint(plan, s.id, { laps: Math.min(200, Math.max(s.ranLaps + 1, s.ranLaps + s.lapsCount + delta)) })

export const addScenario = (plan: RacePlan, s: Scenario): RacePlan =>
  (plan.scenarios.length < MAX_SCENARIOS ? { ...plan, scenarios: [...plan.scenarios, s] } : plan)

export const editScenario = (plan: RacePlan, id: string, patch: Partial<Omit<Scenario, 'id'>>): RacePlan =>
  ({ ...plan, scenarios: plan.scenarios.map((s) => (s.id === id ? { ...s, ...patch } : s)) })

export const removeScenario = (plan: RacePlan, id: string): RacePlan => ({ ...plan, scenarios: plan.scenarios.filter((s) => s.id !== id) })

/** The team follows `s` from here: stints already run stay as they were, the one on track only takes its end from it. */
export function followScenario(plan: RacePlan, s: Pick<Scenario, 'stints'>, currentStint: number | null, target: RacePlan['target']): RacePlan {
  const now = currentStint ?? -1
  const stints: Record<string, StintConfig> = {}
  for (const [id, cfg] of Object.entries(plan.stints)) if (Number(id) <= now) stints[id] = cfg
  for (const [id, cfg] of Object.entries(s.stints)) if (Number(id) > now) stints[id] = cfg
  if (currentStint !== null) {
    const { laps: _laps, ...onTrack } = stints[now] ?? {}
    const laps = s.stints[now]?.laps
    stints[now] = laps ? { ...onTrack, laps } : onTrack
  }
  return { ...plan, stints, target }
}

/**
 * A strategy saved earlier takes the place of the one on screen. Colours, absences and frozen stints stay: they belong
 * to this race. During one, so do its settings and what was run. Drivers the team does not have leave their stints.
 */
export function loadStrategy(plan: RacePlan, saved: RacePlan, currentStint: number | null, members: string[]): RacePlan {
  const ours = (stints: Record<string, StintConfig>) => Object.fromEntries(Object.entries(stints).map(([id, { driver, ...cfg }]) =>
    [id, driver !== undefined && members.includes(driver) ? { driver, ...cfg } : cfg]))
  const stints = ours(saved.stints)
  const scenarios = saved.scenarios.map((s) => ({ ...s, stints: ours(s.stints) }))
  if (currentStint === null) return { ...saved, drivers: plan.drivers, away: plan.away, start_at_ms: plan.start_at_ms, frozen: plan.frozen, stints, scenarios }
  const notes = Object.fromEntries([
    ...Object.entries(plan.notes).filter(([id]) => Number(id) <= currentStint),
    ...Object.entries(saved.notes).filter(([id]) => Number(id) > currentStint),
  ])
  return { ...followScenario(plan, { stints }, currentStint, saved.target), notes, scenarios }
}

export const freezeStint = (plan: RacePlan, session: string, index: number, f: FrozenStint): RacePlan => ({
  ...plan,
  frozen: { session, stints: { ...(plan.frozen.session === session ? plan.frozen.stints : {}), [index]: f } },
})

export const setDriverColor = (plan: RacePlan, user: string, color: string): RacePlan => ({
  ...plan,
  drivers: { ...plan.drivers, [user]: { color } },
})

export const setAway = (plan: RacePlan, user: string, ranges: Away[]): RacePlan => {
  const { [user]: _old, ...away } = plan.away
  return { ...plan, away: ranges.length ? { ...away, [user]: ranges } : away }
}

/** An empty note removes it. */
export function setNote(plan: RacePlan, index: number, text: string): RacePlan {
  const { [index]: _old, ...notes } = plan.notes
  return { ...plan, notes: text ? { ...notes, [index]: text } : notes }
}

/** JSON with object keys sorted: the server may not keep key order. */
export function stableJson(v: unknown): string {
  return JSON.stringify(v, (_k, val: unknown) =>
    isObj(val) ? Object.fromEntries(Object.keys(val).sort().map((k) => [k, val[k]])) : val,
  )
}
