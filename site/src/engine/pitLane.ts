// Time lost driving through the pit lane, measured on the team's own stops.
// A stop's laps (in and out, flagged pit laps in a row) take: n × a normal lap + the lane + the time stopped.
import type { LapRecord } from '../protocol'

/** Stops used for the measure: the latest ones, as the track and traffic stay the same. */
const LAST_STOPS = 5
/** Anything above is a garage visit or a repair, not a stop. */
const MAX_LANE_S = 150

export function pitLaneLoss(laps: LapRecord[], refLap: number | null): number | null {
  if (refLap === null || refLap <= 0) return null
  const losses: number[] = []
  let group: LapRecord[] = []
  const close = () => {
    // Laps recorded before the bridge sent stop times have none: the stop cannot be told from the lane.
    const timed = group.length > 0 && group.every((l) => l.lap_time !== null) && group.some((l) => l.stationary_s != null)
    if (timed) {
      const lost = group.reduce((sum, l) => sum + l.lap_time! - refLap - (l.stationary_s ?? 0), 0)
      if (lost > 0 && lost < MAX_LANE_S) losses.push(lost)
    }
    group = []
  }
  for (const l of laps) {
    if (l.pit_lap && (group.length === 0 || l.lap === group[group.length - 1]!.lap + 1)) group.push(l)
    else {
      close()
      if (l.pit_lap) group.push(l)
    }
  }
  close()
  const last = losses.slice(-LAST_STOPS).sort((a, b) => a - b)
  return last.length ? last[Math.floor(last.length / 2)]! : null
}
