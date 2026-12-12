// Stationary time of a pit stop from the crew timings the game gives (RepairAndRefuel pitStopTimes).
// LMU runs the concurrent operations together and the others one after another; random delays are not counted.
import type { PitStopTimes } from '../protocol'

export interface StopWork {
  fuelL: number
  /** Virtual energy added, in %. */
  vePct: number
  tyres: 0 | 2 | 4
  driverChange: boolean
}

/** insert + remove + amount / rate; 0 when nothing is added or the rate is unknown. */
const fill = (amount: number, rate: number | null, insert: number | null, remove: number | null) =>
  amount > 0 && rate !== null && rate > 0 ? (insert ?? 0) + (remove ?? 0) + amount / rate : 0

export function stopSeconds(t: PitStopTimes, s: StopWork): number {
  const ops: [number, boolean][] = [
    [fill(s.fuelL, t.fuel_fill_lps, t.fuel_insert_s, t.fuel_remove_s), t.fuel_concurrent],
    [fill(s.vePct, t.ve_fill_pct_s, t.ve_insert_s, t.ve_remove_s), t.ve_concurrent],
    [(s.tyres === 4 ? t.four_tyres_s : s.tyres === 2 ? t.two_tyres_s : 0) ?? 0, t.tyres_concurrent],
    [s.driverChange ? (t.driver_change_s ?? 0) : 0, t.driver_concurrent],
  ]
  const together = Math.max(0, ...ops.filter(([, c]) => c).map(([d]) => d))
  return ops.filter(([, c]) => !c).reduce((sum, [d]) => sum + d, together)
}

/** Tyres changed at the stop for a plan setting: '2' or '0', otherwise ('4', 'AUTO', unset) a full set. */
export const tyreChange = (t: string | undefined): 0 | 2 | 4 => (t === '2' ? 2 : t === '0' ? 0 : 4)

/** Tyres used by the stops of a plan; the first stint starts on the car's tyres. */
export const tyresUsed = (stints: { id: number; tyres?: string }[]): number =>
  stints.filter((s) => s.id >= 1).reduce((n, s) => n + tyreChange(s.tyres), 0)
