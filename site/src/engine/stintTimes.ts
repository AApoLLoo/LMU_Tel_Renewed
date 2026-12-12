// When each driver change happened, or will: a lap boundary turned into a wall-clock time.
import type { LapRecord, Stint as StintRun } from '../protocol'

/**
 * Wall-clock time (ms) at the end of `lap`. Laps already run count back from now with their recorded
 * times (the average where one is missing); later laps run at today's pace. Null when that pace is unknown.
 */
export function clockAtLap(p: { lap: number; currentLap: number; laps: LapRecord[]; lapTime: number; intoLapS: number; now: number }): number | null {
  if (p.lap > p.currentLap) return p.lapTime > 0 ? p.now + ((p.lap - p.currentLap) * p.lapTime - p.intoLapS) * 1000 : null
  const times = new Map(p.laps.map((l) => [l.lap, l.lap_time]))
  let back = p.intoLapS
  for (let l = p.lap + 1; l <= p.currentLap; l++) {
    const t = times.get(l)
    back += t != null && t > 0 ? t : p.lapTime
  }
  return p.now - back * 1000
}

/** Lap boundaries of a stint, (from, to]: the laps actually run for past and current stints, the plan's for the rest. */
export function stintBounds(s: { id: number; isDone: boolean; isCurrent: boolean; startLap: number; endLap: number }, runs: StintRun[]): { from: number; to: number } {
  const run = s.isDone || s.isCurrent ? runs[s.id] : undefined
  return { from: run ? run.first_lap - 1 : s.startLap, to: s.isDone && run ? run.last_lap : s.endLap }
}

/** Seconds into the lap being driven, from where the car is on track. */
export function intoLapSeconds(lapDistanceM: number | null | undefined, trackLengthM: number | null | undefined, lapTime: number): number {
  return lapDistanceM != null && trackLengthM ? Math.min(1, Math.max(0, lapDistanceM / trackLengthM)) * lapTime : 0
}

/** Local hh:mm of a clock time, or a dash. */
export const hhmm = (ms: number | null): string => (ms === null ? '—' : new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }))
