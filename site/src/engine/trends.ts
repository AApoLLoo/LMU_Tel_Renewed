// Trends the pit wall reads lap after lap: pace without the fuel load, and each tyre's drift.
import type { LapRecord } from '../protocol'
import { FUEL_S_PER_L } from './constants'

/** One reading of the four tyres (FL, FR, RL, RR) at the end of a lap. */
export interface TyreSample {
  lap: number
  surface: (number | null)[]
  carcass: (number | null)[]
  inner: (number | null)[]
  pressure: (number | null)[]
  optimal: (number | null)[]
}

/** °C from the ideal temperature still read as in the window: the game gives the ideal of each car's tyre, not a width. */
export const TYRE_WINDOW_C = 10

export interface TyreTrend {
  wheel: number
  /** Surface, carcass and inner layer minus the optimal temperature, °C; null when unknown. */
  layersVsOptimal: [number | null, number | null, number | null]
  /** kPa per lap, least squares over the samples; null with fewer than two. */
  pressurePerLap: number | null
}

/**
 * The current stint's laps with their time corrected to an empty tank. Fuel on board at the end of each lap is
 * rebuilt backwards from `currentFuelL`; it stops at the last pit lap, where the fuel added is unknown.
 */
export function fuelCorrectedPace(laps: LapRecord[], currentFuelL: number): { lap: number; raw: number; corrected: number }[] {
  const sorted = [...laps].sort((a, b) => a.lap - b.lap)
  const lastPit = sorted.reduce((m, l) => (l.pit_lap ? l.lap : m), 0)
  const stint = sorted.filter((l) => l.lap > lastPit)
  const out: { lap: number; raw: number; corrected: number }[] = []
  let fuelAtEnd = currentFuelL
  for (let i = stint.length - 1; i >= 0; i--) {
    const l = stint[i]!
    if (!l.invalidated && l.lap_time !== null && l.lap_time > 0) out.unshift({ lap: l.lap, raw: l.lap_time, corrected: l.lap_time - FUEL_S_PER_L * fuelAtEnd })
    fuelAtEnd += l.fuel_used ?? 0
  }
  return out
}

function slope(points: { x: number; y: number }[]): number | null {
  if (points.length < 2) return null
  const n = points.length
  const mx = points.reduce((s, p) => s + p.x, 0) / n
  const my = points.reduce((s, p) => s + p.y, 0) / n
  const sxx = points.reduce((s, p) => s + (p.x - mx) ** 2, 0)
  return sxx === 0 ? null : points.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / sxx
}

export function tyreTrend(samples: TyreSample[]): TyreTrend[] {
  const last = samples[samples.length - 1]
  if (!last) return []
  return [0, 1, 2, 3].map((w) => {
    const opt = last.optimal[w] ?? null
    const vs = (t: number | null | undefined) => (t == null || opt === null ? null : t - opt)
    const pts = samples.flatMap((s) => (s.pressure[w] == null ? [] : [{ x: s.lap, y: s.pressure[w]! }]))
    return { wheel: w, layersVsOptimal: [vs(last.surface[w]), vs(last.carcass[w]), vs(last.inner[w])], pressurePerLap: slope(pts) }
  })
}
