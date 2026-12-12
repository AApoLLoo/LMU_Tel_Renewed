// When the car must stop at the latest, and how much fuel margin the planned stop leaves.

/** Last lap the car can finish on its fuel and (when the class uses it) virtual energy. */
export function lastPossibleLap(p: { currentLap: number; fuelL: number | null; fuelPerLap: number; veFraction: number | null; vePerLapPct: number }): number | null {
  if (p.fuelL === null || p.fuelPerLap <= 0) return null
  const fuelLaps = Math.floor(p.fuelL / p.fuelPerLap)
  const veLaps = p.veFraction !== null && p.vePerLapPct > 0 ? Math.floor((p.veFraction * 100) / p.vePerLapPct) : Infinity
  return p.currentLap + Math.min(fuelLaps, veLaps)
}

export type MarginLevel = 'ok' | 'low' | 'out'

/** Fuel needed to reach the stop, and what is left over, in litres and in laps. */
export function fuelMargin(p: { fuelL: number; fuelPerLap: number; lapsToStop: number }): { toStopL: number; marginL: number; marginLaps: number; level: MarginLevel } {
  const toStopL = p.lapsToStop * p.fuelPerLap
  const marginL = p.fuelL - toStopL
  const marginLaps = p.fuelPerLap > 0 ? marginL / p.fuelPerLap : 0
  return { toStopL, marginL, marginLaps, level: marginLaps < 0 ? 'out' : marginLaps < 1 ? 'low' : 'ok' }
}
