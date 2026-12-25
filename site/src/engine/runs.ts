// A practice session cut into runs out of the pits: what each one measured, and whether one is really faster than another.
import type { LapRecord, Run } from '../protocol'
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

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const used = (x: number | null): x is number => x !== null && x > 0

function measure(session: string, firstLap: number, run: Run | null, laps: LapRecord[]): RunStats {
  const away = laps.filter((l) => !l.pit_lap)
  // A recorded run begins on its out lap, or on a standing start.
  const driven = run?.vehicle ? laps.filter((l) => l.lap !== firstLap) : laps
  const timed = driven.flatMap((l) => (l.lap_time !== null && l.lap_time > 0 && !l.invalidated && !l.pit_lap ? [{ age: l.lap, lapTime: l.lap_time }] : []))
  const limit = (median(timed.map((l) => l.lapTime)) ?? 0) * SLOW_LAP_FACTOR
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
    spreadS: medianS === null ? null : median(times.map((t) => Math.abs(t - medianS))),
    fuelPerLap: mean(away.map((l) => l.fuel_used).filter(used)),
    vePerLap: vePercent(mean(away.map((l) => l.ve_used).filter(used))),
    wearPctPerLap: wear.length ? Math.max(...wear) * 100 : null,
    degS: lapSlope(clean),
  }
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
