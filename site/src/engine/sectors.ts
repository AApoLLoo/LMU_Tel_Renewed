// Best sector times per driver, from the session's valid laps, and the theoretical lap they make.
import type { LapRecord } from '../protocol'

export interface DriverSectors {
  driver: string
  best: (number | null)[]
  theoretical: number | null
}

export function driverSectors(laps: LapRecord[]): DriverSectors[] {
  const byDriver = new Map<string, (number | null)[]>()
  for (const l of laps) {
    const best = byDriver.get(l.driver) ?? [null, null, null]
    byDriver.set(l.driver, best)
    if (l.invalidated || l.pit_lap) continue
    // Laps recorded before the bridge sent sectors have none (missing or nulls).
    ;(l.sectors_s ?? []).forEach((t, i) => {
      if (t !== null && t > 0 && (best[i] === null || t < best[i]!)) best[i] = t
    })
  }
  return [...byDriver].map(([driver, best]) => ({
    driver,
    best,
    theoretical: best.every((b) => b !== null) ? best.reduce((sum: number, b) => sum + b!, 0) : null,
  }))
}
