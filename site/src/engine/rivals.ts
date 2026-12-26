// Rivals read from every car's laps and stops: their stints, their likely next stop, and what it means for us.
import type { FieldHistory } from '../protocol'

export interface RivalStint {
  /** Laps run over (fromLap, toLap]. */
  fromLap: number
  toLap: number
  laps: number
  /** Ended by a stop; the running stint is not done. */
  done: boolean
  /** Seen from its first lap: `laps` is its real length. */
  whole: boolean
  medianLapS: number | null
  /** Pit entry to exit of the stop that ended it; null when unseen or still running. */
  stopS: number | null
}
export type Confidence = 'high' | 'medium' | 'low'
export interface NextStopGuess { lap: number; confidence: Confidence }
export type ThreatKind = 'undercut' | 'undercut_risk' | 'overcut' | 'out_of_reach'

/** Spread of stint lengths (laps) still read as a regular rival. */
const REGULAR_SPREAD = 2
/** Margin over one stop's loss within which a rival can swap places with us through the stops. */
const REACH_MARGIN_S = 5

export function median(xs: number[]): number | null {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

export function rivalStints(h: FieldHistory, vehicleId: number, vehicle: string, currentLap: number): RivalStint[] {
  const mine = <T extends { vehicle_id: number; vehicle: string }>(x: T) => x.vehicle_id === vehicleId && x.vehicle === vehicle
  const laps = h.laps.filter(mine)
  const stops = h.stops.filter(mine).sort((a, b) => a.lap - b.lap)
  const pace = (from: number, to: number) =>
    median(laps.filter((l) => l.lap > from && l.lap <= to && !l.pit && l.lap_time !== null && l.lap_time > 0).map((l) => l.lap_time!))
  const out: RivalStint[] = []
  let from = 0
  let whole = laps.some((l) => l.lap === 1) // opened during the race, the app does not know the stops before
  for (const st of stops) {
    if (st.lap <= from) continue // a second stop counted on the same lap
    const stopS = st.pit_in_s !== null && st.pit_out_s !== null ? st.pit_out_s - st.pit_in_s : null
    out.push({ fromLap: from, toLap: st.lap, laps: st.lap - from, done: true, whole, medianLapS: pace(from, st.lap), stopS })
    from = st.lap
    whole = true
  }
  if (currentLap > from) out.push({ fromLap: from, toLap: currentLap, laps: currentLap - from, done: false, whole, medianLapS: pace(from, currentLap), stopS: null })
  return out
}

/** Typical stint length of a class: the median over its cars of each car's median finished stint. */
export function classStintLaps(h: FieldHistory, cls: string): number | null {
  const cars = new Map<string, { id: number; vehicle: string; last: number }>()
  for (const l of h.laps) {
    if (l.class !== cls) continue
    const k = `${l.vehicle_id}|${l.vehicle}`
    const c = cars.get(k)
    if (!c || l.lap > c.last) cars.set(k, { id: l.vehicle_id, vehicle: l.vehicle, last: l.lap })
  }
  const perCar = [...cars.values()]
    .map((c) => median(rivalStints(h, c.id, c.vehicle, c.last).filter((s) => s.done && s.whole).map((s) => s.laps)))
    .filter((m): m is number => m !== null)
  return median(perCar)
}

/** The lap a rival will likely stop: last stop plus his usual stint; never before his next lap. */
export function nextStop(stints: RivalStint[], fallbackStintLaps: number | null): NextStopGuess | null {
  const done = stints.filter((s) => s.done)
  const lastStop = done.length ? done[done.length - 1]!.toLap : 0
  const current = stints.length ? stints[stints.length - 1]!.toLap : 0
  const at = (len: number, confidence: Confidence) => ({ lap: Math.max(lastStop + len, current + 1), confidence })
  const lens = done.filter((s) => s.whole).map((s) => s.laps)
  if (lens.length >= 2) {
    return at(median(lens)!, Math.max(...lens) - Math.min(...lens) <= REGULAR_SPREAD ? 'high' : 'medium')
  }
  if (lens.length === 1) return at(lens[0]!, 'medium')
  return fallbackStintLaps === null ? null : at(fallbackStintLaps, 'low')
}

/** What a rival's stop means for us. `gapS` > 0: the rival is ahead. */
export function threatOf(p: { gapS: number; rivalStop: NextStopGuess | null; myStopLap: number | null; pitLossS: number }): ThreatKind {
  const { gapS, rivalStop, myStopLap, pitLossS } = p
  if (!rivalStop || myStopLap === null || Math.abs(gapS) > pitLossS + REACH_MARGIN_S || rivalStop.lap === myStopLap) return 'out_of_reach'
  const heStopsLater = rivalStop.lap > myStopLap
  if (gapS > 0) return heStopsLater ? 'undercut' : 'overcut'
  return heStopsLater ? 'overcut' : 'undercut_risk'
}
