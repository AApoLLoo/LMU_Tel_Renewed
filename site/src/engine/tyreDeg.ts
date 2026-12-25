// Tyre degradation per tyre stint: seconds lost per lap of tyre age. The server's laps carry no
// wear nor compound, so a tyre stint runs from one pit stop to the next and only the stint the car
// is on now has a compound.
import type { LapRecord } from '../protocol'

export interface TyreStint {
  stint: number // 1-based display index
  compound: string | null
  /** Account name of the driver of its first lap. */
  driver: string
  laps: { age: number; lapTime: number; valid: boolean }[]
  slope: number | null // seconds lost per lap of tyre age
}

/** Slower than this times the median: held up by traffic or a yellow flag. */
export const SLOW_LAP_FACTOR = 1.07
const MIN_SLOPE_POINTS = 4

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

/** Seconds lost per lap over these laps; null with too few of them. */
export function lapSlope(points: { age: number; lapTime: number }[]): number | null {
  if (points.length < MIN_SLOPE_POINTS) return null
  const n = points.length
  const meanX = points.reduce((s, p) => s + p.age, 0) / n
  const meanY = points.reduce((s, p) => s + p.lapTime, 0) / n
  const num = points.reduce((s, p) => s + (p.age - meanX) * (p.lapTime - meanY), 0)
  const den = points.reduce((s, p) => s + (p.age - meanX) ** 2, 0)
  return num / den
}

function stintSlope(laps: TyreStint['laps'], hasNextStint: boolean): number | null {
  // Drop the out-lap (age 1), invalidated laps and, if the car pits next, the in-lap.
  const usable = laps.filter((l) => l.age >= 2).slice(0, hasNextStint ? -1 : undefined).filter((l) => l.valid)
  if (usable.length === 0) return null
  // Drop traffic / yellow laps relative to the median pace.
  const limit = median(usable.map((l) => l.lapTime)) * SLOW_LAP_FACTOR
  return lapSlope(usable.filter((l) => l.lapTime <= limit))
}

export function splitTyreStints(laps: LapRecord[], currentCompound: string | null): TyreStint[] {
  // As the server's stints: a new one starts on the lap after a pit lap; consecutive pit laps
  // (in-lap and out-lap of one stop) start a single one, at the last of them.
  const groups: { first: number; laps: LapRecord[] }[] = []
  let prev: LapRecord | null = null
  for (const lap of laps) {
    const cur = groups[groups.length - 1]
    if (!cur || (prev !== null && prev.pit_lap && cur.first < prev.lap)) groups.push({ first: lap.lap, laps: [] })
    groups[groups.length - 1]!.laps.push(lap)
    prev = lap
  }
  return groups.map((group, i) => {
    const timed = group.laps.filter((l) => l.lap_time !== null && l.lap_time > 0)
    const points = timed.map((l, idx) => ({ age: idx + 1, lapTime: l.lap_time!, valid: !l.invalidated }))
    const last = i === groups.length - 1
    return {
      stint: i + 1,
      compound: last ? currentCompound : null,
      driver: group.laps[0]!.driver,
      laps: points,
      slope: stintSlope(points, !last),
    }
  }).filter((s) => s.laps.length > 0)
}
