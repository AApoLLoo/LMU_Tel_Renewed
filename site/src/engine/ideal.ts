// The best of each corner over the laps of a session: the lap they make together, and where there is time left.
import { compareLaps, cornerLosses, cutCorners, readAt, reasonOf, timeline, type Trace } from './traces'

export interface TimedLap extends Trace { lap: number; lapTime: number }
export interface IdealCorner {
  n: number
  /** Distance of its slowest point along the lap, in m. */
  apex: number
  /** Seconds the best lap leaves there. */
  gainS: number
  /** The lap that was fastest there. */
  lap: number
  /** What the best lap does otherwise; empty when it drives it alike. */
  why: string
}
export interface Ideal { best: number; bestS: number; idealS: number; corners: IdealCorner[] }

/** Laps read for it: slower ones seldom hold a best corner, and each is a download. */
export const IDEAL_LAPS = 15
const STEP_M = 5
/** A trace that misses more than this at one end, against the others, is left aside. */
const MISSING_M = 100
const SAME_CORNER_M = 60

/** Cut at the corners of the best lap. The pieces of a lap add up to its time. Null without two whole laps. */
export function idealLap(laps: TimedLap[]): Ideal | null {
  const drawn = laps.filter((l) => l.samples.length > 1)
  const [from, to] = [Math.min(...drawn.map((l) => l.samples[0]!.distance_m)), Math.max(...drawn.map((l) => l.samples[l.samples.length - 1]!.distance_m))]
  const whole = drawn.filter((l) => l.samples[0]!.distance_m <= from + MISSING_M && l.samples[l.samples.length - 1]!.distance_m >= to - MISSING_M).sort((a, b) => a.lapTime - b.lapTime)
  const best = whole[0]
  if (!best || whole.length < 2) return null
  const along = (t: Trace) => t.samples.map((p) => p.distance_m)
  const xs = along(best)
  const [first, last] = [xs[0]!, xs[xs.length - 1]!]
  const grid = Array.from({ length: Math.floor((last - first) / STEP_M) + 1 }, (_, i) => first + i * STEP_M)
  const { apexes, bounds } = cutCorners(readAt(xs, best.samples.map((p) => p.speed_kmh), grid), STEP_M)
  const cuts = bounds.slice(1, -1).map((i) => grid[i]!)
  if (!apexes.length) return null
  const pieces = whole.map((l) => {
    const at = [0, ...readAt(along(l), timeline(l.samples, l.lapTime), cuts), l.lapTime]
    return { lap: l, s: at.slice(1).map((t, i) => t - at[i]!) }
  })
  const own = pieces[0]!
  const corners = apexes.map((apex, k) => {
    const top = pieces.reduce((a, b) => (b.s[k]! < a.s[k]! ? b : a), own)
    const there = top === own ? null : compareLaps(top.lap, best)
    // That lap may be cut into other corners: the one at the same place.
    const same = there && cornerLosses(there).find((c) => Math.abs(c.apex - grid[apex]!) <= SAME_CORNER_M)
    return { n: k + 1, apex: grid[apex]!, gainS: own.s[k]! - top.s[k]!, lap: top.lap.lap, why: same ? reasonOf(same) : '' }
  })
  return { best: best.lap, bestS: best.lapTime, idealS: best.lapTime - corners.reduce((sum, c) => sum + c.gainS, 0), corners }
}
