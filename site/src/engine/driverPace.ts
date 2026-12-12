// Pace of each driver over the session: average and best of the valid green laps, how regular they are,
// and what they use per lap (laps the game deleted still burn fuel, as in the server's averages).
import type { LapRecord } from '../protocol'

export interface DriverPace {
  driver: string
  /** Valid green laps counted for the pace. */
  laps: number
  avg: number | null
  best: number | null
  /** Standard deviation of those laps, in s; needs 2 laps. */
  spread: number | null
  fuelPerLap: number | null
  /** Fraction of virtual energy per lap. */
  vePerLap: number | null
}

const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null)

export function driverPace(laps: LapRecord[]): DriverPace[] {
  const byDriver = new Map<string, LapRecord[]>()
  for (const l of laps) byDriver.set(l.driver, [...(byDriver.get(l.driver) ?? []), l])
  return [...byDriver].map(([driver, own]) => {
    const green = own.filter((l) => !l.pit_lap)
    const times = green.filter((l) => !l.invalidated && l.lap_time !== null).map((l) => l.lap_time!)
    const avg = mean(times)
    return {
      driver,
      laps: times.length,
      avg,
      best: times.length ? Math.min(...times) : null,
      spread: avg !== null && times.length >= 2 ? Math.sqrt(mean(times.map((t) => (t - avg) ** 2))!) : null,
      fuelPerLap: mean(green.flatMap((l) => (l.fuel_used !== null ? [l.fuel_used] : []))),
      vePerLap: mean(green.flatMap((l) => (l.ve_used !== null ? [l.ve_used] : []))),
    }
  })
}
