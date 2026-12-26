// A practice session cut into runs out of the pits: what each one measured, and whether one is really faster than another.
import type { LapRecord, Run } from '../protocol'
import type { Measured } from '../strategy/plan'
import { vePercent } from './inputs'
import { median } from './rivals'
import { lapSlope, SLOW_LAP_FACTOR } from './tyreDeg'
import { tyreWear, wearFromLaps } from './tyreWear'

export interface RunStats {
  session: string
  firstLap: number
  /** Null while its first lap is being driven. */
  lastLap: number | null
  run: Run | null
  /** Laps driven, the out lap left aside. */
  done: number
  /** Laps that say something of the pace: valid, away from the pits, not held up. */
  clean: number
  bestS: number | null
  bestLap: number | null
  medianS: number | null
  /** Median distance to the median: how even the laps are. */
  spreadS: number | null
  fuelPerLap: number | null
  /** %. */
  vePerLap: number | null
  /** Of the tyre that wears most. */
  wearPctPerLap: number | null
  /** Seconds lost per lap, the fuel burnt included. */
  degS: number | null
  /** Laps since it left the pits, on average over the clean ones. */
  age: number | null
}

export type Verdict = 'a' | 'b' | 'inconclusive'
export type RunWarning = 'few_laps' | 'fuel' | 'wet' | 'car'
export interface RunComparison {
  /** Seconds a lap of `b` takes more than one of `a`. */
  deltaS: number | null
  verdict: Verdict
  warnings: RunWarning[]
}

/** Clean laps a run needs before its pace means anything. */
export const MIN_CLEAN = 5
const MIN_GAP_S = 0.1
const FUEL_GAP_L = 10
const WET_GAP = 0.05

/** Slower than this, a lap was held up by traffic or a yellow flag. */
export const cleanLimit = (times: number[]) => (median(times) ?? 0) * SLOW_LAP_FACTOR
/** Median distance to the median: how even these laps are. */
export const spreadOf = (times: number[]) => { const m = median(times); return m === null ? null : median(times.map((t) => Math.abs(t - m))) }

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const used = (x: number | null): x is number => x !== null && x > 0

function measure(session: string, firstLap: number, run: Run | null, laps: LapRecord[]): RunStats {
  const away = laps.filter((l) => !l.pit_lap)
  // A recorded run begins on its out lap, or on a standing start.
  const driven = run?.vehicle ? laps.filter((l) => l.lap !== firstLap) : laps
  const timed = driven.flatMap((l) => (l.lap_time !== null && l.lap_time > 0 && !l.invalidated && !l.pit_lap ? [{ age: l.lap, lapTime: l.lap_time }] : []))
  const limit = cleanLimit(timed.map((l) => l.lapTime))
  const clean = timed.filter((l) => l.lapTime <= limit)
  const times = clean.map((l) => l.lapTime)
  const medianS = median(times)
  const best = clean.length ? clean.reduce((a, b) => (b.lapTime < a.lapTime ? b : a)) : null
  const wear = tyreWear(wearFromLaps(away))?.perLap.filter((w): w is number => w !== null) ?? []
  return {
    session, firstLap, run, done: driven.length, clean: clean.length, medianS,
    lastLap: laps[laps.length - 1]?.lap ?? null,
    bestS: best?.lapTime ?? null,
    bestLap: best?.age ?? null,
    spreadS: spreadOf(times),
    fuelPerLap: mean(away.map((l) => l.fuel_used).filter(used)),
    vePerLap: vePercent(mean(away.map((l) => l.ve_used).filter(used))),
    wearPctPerLap: wear.length ? Math.max(...wear) * 100 : null,
    degS: lapSlope(clean),
    age: mean(clean.map((l) => l.age - firstLap)),
  }
}

/** Middle of the values once each counts as many times as its weight. */
function weightedMedian(values: { v: number; w: number }[]): number | null {
  const sorted = [...values].sort((a, b) => a.v - b.v)
  const half = sorted.reduce((s, x) => s + x.w, 0) / 2
  let sum = 0
  for (const [i, x] of sorted.entries()) {
    sum += x.w
    if (sum === half) return (x.v + sorted[i + 1]!.v) / 2
    if (sum > half) return x.v
  }
  return null
}

/** What these runs say of a race lap, each counting for its clean laps; null when that is too little, or not one car in one weather. */
export function measuredFrom(runs: RunStats[], track: string): Measured | null {
  const told = runs.filter((r) => r.clean > 0)
  const laps = told.reduce((n, r) => n + r.clean, 0)
  const vehicles = new Set(told.flatMap((r) => r.run?.vehicle || []))
  const wet = told.flatMap((r) => r.run?.wetness ?? [])
  const middle = (of: (r: RunStats) => number | null) => weightedMedian(told.flatMap((r) => { const v = of(r); return v === null ? [] : [{ v, w: r.clean }] }))
  const deg = middle((r) => r.degS)
  const tyre_deg_s = deg === null ? null : Math.max(0, deg)
  // Taken back to new tyres, which is where a race stint starts.
  const lap_time_s = middle((r) => (r.medianS === null ? null : r.medianS - (tyre_deg_s ?? 0) * (r.age ?? 0)))
  const fuel_per_lap = middle((r) => r.fuelPerLap)
  if (laps < MIN_CLEAN || vehicles.size > 1 || Math.max(...wet) - Math.min(...wet) > WET_GAP || lap_time_s === null || fuel_per_lap === null) return null
  return { track, vehicle: [...vehicles][0] ?? '', laps, lap_time_s, tyre_deg_s, fuel_per_lap, ve_per_lap: middle((r) => r.vePerLap) ?? 0 }
}

/** A run starts where the bridge saw the car leave the pits; before the bridge said so, after a lap through them. */
export function splitRuns(laps: LapRecord[], runs: Run[]): RunStats[] {
  // Without a vehicle, a run was only noted.
  const starts = runs.filter((r) => r.vehicle).map((r) => r.first_lap).sort((a, b) => a - b)
  const groups = new Map<number, LapRecord[]>()
  let first: number | null = null
  let prev: LapRecord | null = null
  for (const l of laps) {
    const told = starts.filter((s) => s <= l.lap).pop()
    if (told !== undefined) first = told
    // The in lap and the out lap of one stop start a single run, at the last of them.
    else if (first === null || (prev?.pit_lap && first < prev.lap)) first = l.lap
    groups.set(first, [...(groups.get(first) ?? []), l])
    prev = l
  }
  const last = starts[starts.length - 1]
  if (last !== undefined && !groups.has(last)) groups.set(last, [])
  const session = laps[0]?.session_id ?? runs[0]?.session_id ?? ''
  return [...groups].map(([at, own]) => measure(session, at, runs.find((r) => r.first_lap === at) ?? null, own))
}

/** Says a run is faster only when the gap is wider than what their own laps vary by. */
export function compareRuns(a: RunStats, b: RunStats): RunComparison {
  const apart = (x: number | null | undefined, y: number | null | undefined, max: number) => x != null && y != null && Math.abs(x - y) > max
  const warnings: RunWarning[] = []
  if (a.clean < MIN_CLEAN || b.clean < MIN_CLEAN) warnings.push('few_laps')
  if (apart(a.run?.fuel_l, b.run?.fuel_l, FUEL_GAP_L)) warnings.push('fuel')
  if (apart(a.run?.wetness, b.run?.wetness, WET_GAP)) warnings.push('wet')
  if (a.run?.vehicle && b.run?.vehicle && a.run.vehicle !== b.run.vehicle) warnings.push('car')
  const deltaS = a.medianS === null || b.medianS === null ? null : b.medianS - a.medianS
  const comparable = !warnings.includes('few_laps') && !warnings.includes('car')
  const clear = deltaS !== null && Math.abs(deltaS) > Math.max(MIN_GAP_S, a.spreadS ?? 0, b.spreadS ?? 0)
  return { deltaS, verdict: comparable && clear ? (deltaS < 0 ? 'b' : 'a') : 'inconclusive', warnings }
}
