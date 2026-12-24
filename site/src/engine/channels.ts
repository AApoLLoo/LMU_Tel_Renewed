// Every channel the bridge records along a lap, in the unit it is read in, and its values at given distances.
import type { LapSample } from '../protocol'
import { readAt } from './traces'

export const FAMILIES = ['Pilotage', 'Moteur', 'Pneus', 'Freins', 'Châssis', 'Aéro'] as const
/** Order of the four values of a wheel channel. */
export const WHEELS = ['Avant gauche', 'Avant droit', 'Arrière gauche', 'Arrière droit'] as const

export interface Channel {
  id: string
  label: string
  family: (typeof FAMILIES)[number]
  unit: string
  digits: number
  /** One value per wheel: `read` takes the wheel. */
  wheels?: boolean
  /** Goes from one value to the next without passing in between. */
  step?: boolean
  /** Always drawn over this range, so a pedal reads as pressed or not. */
  range?: [number, number]
  read: (s: LapSample, wheel: number) => number | null
}

type Of<T> = { [K in keyof LapSample]: LapSample[K] extends T ? K : never }[keyof LapSample]
type Wheels = [number, number, number, number]

const one = (id: Of<number | null>, label: string, family: Channel['family'], unit: string, digits: number, k = 1, more: Partial<Channel> = {}): Channel => ({
  id, label, family, unit, digits, ...more,
  read: (s) => {
    const v = s[id]
    return v === null ? null : v * k
  },
})
const four = (id: Of<Wheels>, label: string, family: Channel['family'], unit: string, digits: number, k = 1, more: Partial<Channel> = {}): Channel => ({
  id, label, family, unit, digits, wheels: true, ...more, read: (s, w) => s[id][w]! * k,
})
const PEDAL = { range: [0, 100] as [number, number] }

export const CHANNELS: Channel[] = [
  one('speed_kmh', 'Vitesse', 'Pilotage', 'km/h', 0),
  one('throttle', 'Gaz', 'Pilotage', '%', 0, 100, PEDAL),
  one('brake', 'Frein', 'Pilotage', '%', 0, 100, PEDAL),
  one('steering', 'Volant', 'Pilotage', '%', 0, 100),
  one('gear', 'Rapport', 'Pilotage', '', 0, 1, { step: true }),
  one('throttle_raw', 'Gaz au pied', 'Pilotage', '%', 0, 100, PEDAL),
  one('brake_raw', 'Frein au pied', 'Pilotage', '%', 0, 100, PEDAL),
  one('clutch_raw', 'Embrayage', 'Pilotage', '%', 0, 100, PEDAL),
  one('rpm', 'Régime', 'Moteur', 'tr/min', 0),
  one('fuel_l', 'Carburant', 'Moteur', 'L', 1),
  one('ve_fraction', 'Énergie virtuelle', 'Moteur', '%', 1, 100),
  four('tyre_carcass_c', 'Carcasse', 'Pneus', '°C', 0),
  four('tyre_inner_layer_c', 'Couche interne', 'Pneus', '°C', 0),
  four('tyre_wear', 'Gomme restante', 'Pneus', '%', 1, 100),
  four('tyre_load', 'Charge', 'Pneus', 'kN', 1, 0.001),
  four('lateral_force', 'Force latérale', 'Pneus', 'kN', 1, 0.001),
  four('longitudinal_force', 'Force longitudinale', 'Pneus', 'kN', 1, 0.001),
  four('brake_temp_c', 'Température', 'Freins', '°C', 0),
  four('brake_pressure', 'Pression', 'Freins', '%', 0, 100, PEDAL),
  four('ride_height', 'Hauteur de caisse', 'Châssis', 'mm', 0, 1000),
  four('suspension_deflection', 'Débattement', 'Châssis', 'mm', 0, 1000),
  four('suspension_force', 'Force de suspension', 'Châssis', 'kN', 1, 0.001),
  one('downforce_front', 'Appui avant', 'Aéro', 'kN', 1, 0.001),
  one('downforce_rear', 'Appui arrière', 'Aéro', 'kN', 1, 0.001),
  {
    id: 'aero_balance', label: "Part de l'appui à l'avant", family: 'Aéro', unit: '%', digits: 1,
    read: (s) => (s.downforce_front + s.downforce_rear ? (100 * s.downforce_front) / (s.downforce_front + s.downforce_rear) : null),
  },
  one('drag', 'Traînée', 'Aéro', 'kN', 1, 0.001),
]

/** A temperature the game left at 0 K, once in °C. */
const ZERO_KELVIN = -273

/** The channel at each distance of `at` (ascending), or null when the game never filled it. */
export function resample(samples: LapSample[], at: number[], c: Channel, wheel = 0): number[] | null {
  const xs: number[] = []
  const ys: number[] = []
  for (const s of samples) {
    const v = c.read(s, wheel)
    if (v === null || !Number.isFinite(v)) continue
    xs.push(s.distance_m)
    ys.push(v)
  }
  if (!ys.some((v) => v !== 0 && !(c.unit === '°C' && v <= ZERO_KELVIN))) return null
  return readAt(xs, ys, at, c.step)
}
