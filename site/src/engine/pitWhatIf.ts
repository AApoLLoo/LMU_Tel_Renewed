// "What if we stop": where we come out if we stop this lap, the next one, or later.
import type { FieldVehicle } from '../protocol'

export interface WhatIfCar { name: string; cls: string; gapS: number /* > 0: ahead of us when we come out */ }
export interface WhatIf { lapsFromNow: number; position: number; classPosition: number; around: WhatIfCar[] }

export interface ExitGap { v: FieldVehicle; gap: number; sameClass: boolean }

/** Each other car's gap to us (s, > 0 ahead) when we leave the pits after stopping in `lapsFromNow` laps. */
export function exitGaps(p: {
  vehicles: FieldVehicle[]; trackLength: number; myLapTime: number; pitLossS: number; lapsFromNow: number
  paceOf: (v: FieldVehicle) => number | null; rivalStopLoss: (v: FieldVehicle, withinLaps: number) => number
}): ExitGap[] | null {
  const me = p.vehicles.find((v) => v.is_player)
  if (!me) return null
  // Race distance (laps + lap distance) is exact, lapped cars included; the gap to the leader is only a fallback.
  const useDistance = p.trackLength > 0 && p.myLapTime > 0 && me.lap_distance_m !== null
  const secondsAhead = (v: FieldVehicle) => useDistance
    ? ((((v.laps ?? 0) - (me.laps ?? 0)) * p.trackLength + (v.lap_distance_m ?? 0) - (me.lap_distance_m ?? 0)) / p.trackLength) * p.myLapTime
    : (me.gap_leader_s ?? 0) - (v.gap_leader_s ?? 0)
  return p.vehicles
    .filter((v) => v !== me)
    .map((v) => {
      const pace = p.paceOf(v)
      const drift = p.lapsFromNow && pace ? (p.myLapTime - pace) * p.lapsFromNow : 0
      // While I stop, every other car gains the whole pit loss on me; one that stops too gives it back.
      return { v, gap: secondsAhead(v) + drift + p.pitLossS - p.rivalStopLoss(v, p.lapsFromNow), sameClass: v.class === me.class }
    })
}

const nameOf = (v: FieldVehicle) => v.driver || `Voiture #${v.id}`

export function pitWhatIf(p: Parameters<typeof exitGaps>[0]): WhatIf | null {
  const gaps = exitGaps(p)
  if (!gaps) return null
  const ahead = gaps.filter((g) => g.gap > 0).sort((a, b) => a.gap - b.gap)
  const behind = gaps.filter((g) => g.gap <= 0).sort((a, b) => b.gap - a.gap)
  const car = (g: ExitGap): WhatIfCar => ({ name: nameOf(g.v), cls: g.v.class, gapS: g.gap })
  return {
    lapsFromNow: p.lapsFromNow,
    position: ahead.length + 1,
    classPosition: ahead.filter((g) => g.sameClass).length + 1,
    around: [...ahead.slice(0, 2).reverse(), ...behind.slice(0, 2)].map(car),
  }
}
