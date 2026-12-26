import { WAITING } from '../format'
import type { Averages, Car } from '../protocol'

const laps = (left: number | null | undefined, perLap: number | null) => (left != null && perLap ? `${(left / perLap).toFixed(1)} tours` : WAITING)

/** What an open garage shows of its car, in short. `energy` is null for a car that has none. */
export function carText(car: Car | null, averages: Averages): { fuel: string; energy: string | null; tyres: string } {
  const wear = car?.tyres.wear
  return {
    fuel: laps(car?.fuel_l, averages.fuel_per_lap),
    energy: averages.ve_per_lap === null ? null : laps(car?.ve_fraction, averages.ve_per_lap),
    tyres: wear?.some((w) => w !== null) ? `${wear.map((w) => (w === null ? WAITING : Math.round(w * 100))).join(' ')} %` : WAITING,
  }
}
