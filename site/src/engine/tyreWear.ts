// Tyre wear per lap on the current set, and laps left before a set is worn out.
import type { LapRecord } from '../protocol'
import { tyreChange } from './pitStop'

/** Wear fraction left (1 = new) below which a tyre counts as worn out. */
export const WORN_OUT = 0.3
/** A wheel gaining this much wear back between two laps means a new set went on. */
const NEW_SET_JUMP = 0.05

export interface WearEntry {
  lap: number
  wear: (number | null)[]
}

export function tyreWear(history: WearEntry[]): { perLap: (number | null)[]; lapsLeft: number | null } | null {
  let start = 0
  for (let i = 1; i < history.length; i++) {
    const prev = history[i - 1]!.wear
    if (history[i]!.wear.some((w, k) => w !== null && prev[k] != null && w - prev[k]! > NEW_SET_JUMP)) start = i
  }
  const set = history.slice(start)
  if (set.length < 2) return null
  const first = set[0]!
  const last = set[set.length - 1]!
  const laps = last.lap - first.lap
  if (laps <= 0) return null
  const perLap = last.wear.map((w, k) => (w !== null && first.wear[k] != null ? (first.wear[k]! - w) / laps : null))
  const left = perLap.flatMap((r, k) => (r !== null && r > 0 ? [(last.wear[k]! - WORN_OUT) / r] : []))
  return { perLap, lapsLeft: left.length ? Math.max(0, Math.floor(Math.min(...left))) : null }
}

/** Wear history from the session's laps (laps recorded before wear was kept are skipped). */
export const wearFromLaps = (laps: LapRecord[]): WearEntry[] =>
  laps.filter((l) => l.tyre_wear?.some((w) => w !== null)).map((l) => ({ lap: l.lap, wear: l.tyre_wear }))

/**
 * Laps the plan asks of the current set beyond what it has left: to the end of the current stint, plus the
 * following stints that keep their tyres ('0'). `null` when the set lasts, or when wear is not known yet.
 */
export function tyreShortfall(
  lapsLeft: number | null,
  stints: { endLap: number; lapsCount: number; tyres?: string; isCurrent: boolean }[],
  currentLap: number,
): number | null {
  if (lapsLeft === null) return null
  const at = stints.findIndex((s) => s.isCurrent)
  if (at < 0) return null
  let needed = stints[at]!.endLap - currentLap
  for (const s of stints.slice(at + 1)) {
    if (tyreChange(s.tyres) !== 0) break
    needed += s.lapsCount
  }
  return needed > lapsLeft ? needed - lapsLeft : null
}
