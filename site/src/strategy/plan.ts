// The team's shared race plan. The server stores it as opaque JSON; its shape belongs to the site.
// Reading it never throws: a missing or ill-typed field takes its default.

export interface StintConfig {
  /** Account name. */
  driver?: string
  tyres?: string
  fuel?: number | 'FULL'
  fuel_energy_ratio?: number
  laps?: number
  repaired?: boolean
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
}

export interface RacePlan {
  schema: 1
  race: RaceSettings
  drivers: Record<string, { color: string }>
  /** Keyed by stint index. */
  stints: Record<string, StintConfig>
  /** Keyed by stint index. */
  notes: Record<string, string>
}

export const DEFAULT_PLAN: RacePlan = {
  schema: 1,
  race: { duration_h: 24, tank_l: 90, fuel_per_lap: 3.0, ve_per_lap: 0, pit_time_s: 60, drive_min_s: 0, drive_max_s: 0 },
  drivers: {},
  stints: {},
  notes: {},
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
  if (num(v.fuel_energy_ratio)) s.fuel_energy_ratio = v.fuel_energy_ratio
  if (num(v.laps)) s.laps = v.laps
  if (typeof v.repaired === 'boolean') s.repaired = v.repaired
  return s
}

export function parsePlan(raw: unknown): RacePlan {
  const p = isObj(raw) ? raw : {}
  const r = isObj(p.race) ? p.race : {}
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
  }
}

export const setRace = (plan: RacePlan, patch: Partial<RaceSettings>): RacePlan => ({ ...plan, race: { ...plan.race, ...patch } })

export const setStint = (plan: RacePlan, index: number, patch: Partial<StintConfig>): RacePlan => ({
  ...plan,
  stints: { ...plan.stints, [index]: { ...plan.stints[index], ...patch } },
})

/** Ends the stint being driven on the current lap: the car boxes this lap. */
export const boxThisLap = (plan: RacePlan, current: { id: number; startLap: number }, currentLap: number): RacePlan =>
  setStint(plan, current.id, { laps: currentLap - current.startLap + 1 })

export const setDriverColor = (plan: RacePlan, user: string, color: string): RacePlan => ({
  ...plan,
  drivers: { ...plan.drivers, [user]: { color } },
})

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
