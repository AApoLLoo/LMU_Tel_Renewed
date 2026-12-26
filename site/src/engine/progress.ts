// How a driver gets better with one car on one circuit, month after month.
import type { DrivenRun } from '../protocol'
import { cleanLimit, MIN_CLEAN, spreadOf } from './runs'
import { median } from './rivals'

export interface Month {
  /** "2026-12" */
  month: string
  /** Clean ones. */
  laps: number
  bestS: number
  /** Against the best before this month: < 0 faster. Null the first month. */
  gainS: number | null
  /** Median distance to the pace over the runs long enough to tell; null without one. */
  evenS: number | null
}
export interface Day { ms: number; bestS: number }

/** Above this, the track counts as wet. */
const WET = 0.05
export const weather = (r: { wetness: number | null }): 'dry' | 'wet' | null => (r.wetness === null ? null : r.wetness > WET ? 'wet' : 'dry')
/** The game's name of an entry without its number: the same car from one race to the next. */
export const carName = (vehicle: string) => vehicle.replace(/ #\d.*$/, '')
export const cleanLaps = (laps: number[]) => { const limit = cleanLimit(laps); return laps.filter((t) => t <= limit) }

const pad = (n: number) => String(n).padStart(2, '0')

/** Of runs already chosen for one driver, one car, one circuit and one weather. */
export function progress(runs: DrivenRun[]): { months: Month[]; days: Day[] } {
  const told = runs.map((r) => ({ ms: r.at_ms, clean: cleanLaps(r.laps_s) })).filter((r) => r.clean.length).sort((a, b) => a.ms - b.ms)
  const byMonth = new Map<string, number[][]>()
  const byDay = new Map<number, number>()
  for (const { ms, clean } of told) {
    const at = new Date(ms)
    const month = `${at.getFullYear()}-${pad(at.getMonth() + 1)}`
    const day = new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()
    byMonth.set(month, [...(byMonth.get(month) ?? []), clean])
    byDay.set(day, Math.min(byDay.get(day) ?? Infinity, ...clean))
  }
  let before: number | null = null
  const months = [...byMonth].map(([month, all]) => {
    const bestS = Math.min(...all.flat())
    const gainS = before === null ? null : bestS - before
    before = Math.min(before ?? Infinity, bestS)
    return { month, laps: all.flat().length, bestS, gainS, evenS: median(all.filter((laps) => laps.length >= MIN_CLEAN).map((laps) => spreadOf(laps)!)) }
  })
  return { months, days: [...byDay].map(([ms, bestS]) => ({ ms, bestS })) }
}
