// The settings of a car as the garage names them, in French, and what changed between two setups.
import type { SetupValue } from '../protocol'

/** Settings of the whole car, by the game's name without its VM_ prefix. */
export const GROUPS: { title: string; names: Record<string, string> }[] = [
  { title: 'Aérodynamique et refroidissement', names: {
    FRONT_WING: 'Aileron avant', REAR_WING: 'Aileron arrière', BRAKE_DUCTS: 'Écopes de frein avant', BRAKE_DUCTS_REAR: 'Écopes de frein arrière',
    WATER_RADIATOR: "Radiateur d'eau", OIL_RADIATOR: "Radiateur d'huile",
  } },
  { title: 'Freins et transmission', names: {
    BRAKE_BALANCE: 'Répartition de freinage', BRAKE_PRESSURE: 'Pression de freinage', BRAKE_MIGRATION: 'Migration de freinage',
    DIFF_PRELOAD: 'Précharge du différentiel', DIFF_POWER: 'Différentiel en accélération', DIFF_COAST: 'Différentiel en décélération',
  } },
  { title: 'Électronique et moteur', names: {
    TRACTIONCONTROLMAP: 'Antipatinage', TRACTIONCONTROLPOWERCUTMAP: 'Antipatinage : coupure', TRACTIONCONTROLSLIPANGLEMAP: 'Antipatinage : glissement',
    ANTILOCKBRAKESYSTEMMAP: 'ABS', ENGINE_MIXTURE: 'Cartographie moteur', REGEN_LEVEL: 'Récupération',
  } },
  { title: 'Châssis', names: {
    FRONT_ANTISWAY: 'Barre antiroulis avant', REAR_ANTISWAY: 'Barre antiroulis arrière', FRONT_TOEIN: 'Pincement avant', REAR_TOEIN: 'Pincement arrière', STEER_LOCK: 'Angle de braquage',
  } },
  { title: 'Départ et arrêts', names: { FUEL_LEVEL: 'Carburant', VIRTUAL_ENERGY: 'Énergie virtuelle', NUM_PITSTOPS: "Nombre d'arrêts" } },
]
export const WHEELS = [['FL', 'Avant gauche'], ['FR', 'Avant droit'], ['RL', 'Arrière gauche'], ['RR', 'Arrière droit']] as const
export const WHEEL_NAMES: Record<string, string> = {
  COMPOUND: 'Gomme', PRESSURE: 'Pression', CAMBER: 'Carrossage', TOE: 'Pincement', SPRING: 'Ressort', RIDEHEIGHT: 'Hauteur de caisse', PACKERS: 'Cales',
  SLOWBUMP: 'Compression lente', SLOWREBOUND: 'Détente lente', FASTBUMP: 'Compression rapide', FASTREBOUND: 'Détente rapide',
}
/** A setting without a French name here: the game's own name, readable. */
export const plain = (key: string) => { const s = key.replace(/^[VW]M_/, '').replaceAll('_', ' ').toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1) }

/** A setting of one wheel: its name and the wheel. */
export const WHEEL_KEY = /^WM_(.+)-W_(FL|FR|RL|RR)$/
/** Chosen for each run whatever the setup: fuel, energy, stops and tyres. */
const NOT_SETUP = /FUEL_LEVEL|FUEL_CAPACITY|VIRTUAL_ENERGY|PITSTOP|COMPOUND/
export const isSetup = (s: { key: string }) => !NOT_SETUP.test(s.key)
/** The same setting on the other side of the car, when it has one. */
export const twin = (key: string) => (WHEEL_KEY.test(key) ? key.replace(/[LR]$/, (side) => (side === 'L' ? 'R' : 'L')) : null)

/** The settings of the whole car, in their groups. */
export function byGroup<S extends { key: string }>(setup: S[]): { title: string; settings: { label: string; s: S }[] }[] {
  const car = setup.filter((s) => !/^WM_.+-W_/.test(s.key))
  const known = new Set(GROUPS.flatMap((g) => Object.keys(g.names)))
  return [
    ...GROUPS.map((g) => ({ title: g.title, settings: car.flatMap((s) => { const label = g.names[s.key.replace(/^VM_/, '')]; return label ? [{ label, s }] : [] }) })),
    { title: 'Autres réglages', settings: car.filter((s) => !known.has(s.key.replace(/^VM_/, ''))).map((s) => ({ label: plain(s.key), s })) },
  ].filter((g) => g.settings.length)
}

/** Those of the wheels: a row for each, with its four wheels. */
export function wheelRows<S extends { key: string }>(setup: S[]): { name: string; wheels: Map<string, S> }[] {
  const rows = new Map<string, Map<string, S>>()
  for (const s of setup) {
    const [, name, wheel] = WHEEL_KEY.exec(s.key) ?? []
    if (name && wheel) rows.set(name, (rows.get(name) ?? new Map<string, S>()).set(wheel, s))
  }
  const order = Object.keys(WHEEL_NAMES)
  const rank = (name: string) => (order.includes(name) ? order.indexOf(name) : order.length)
  return [...rows].map(([name, wheels]) => ({ name, wheels })).sort((a, b) => rank(a.name) - rank(b.name))
}

export function label(key: string): string {
  const [, name, wheel] = WHEEL_KEY.exec(key) ?? []
  if (name) return `${WHEEL_NAMES[name] ?? plain(name)}, ${WHEELS.find(([id]) => id === wheel)![1].toLowerCase()}`
  const known = key.replace(/^VM_/, '')
  return GROUPS.find((g) => g.names[known])?.names[known] ?? plain(key)
}

/** The settings both setups have at another notch. The text is only shown: the game writes it in its own language. */
export function setupDiff(a: SetupValue[], b: SetupValue[]): { key: string; label: string; a: string; b: string }[] {
  const after = new Map(b.map((s) => [s.key, s]))
  return a.flatMap((s) => {
    const other = after.get(s.key)
    return !other || other.value === s.value || !isSetup(s) ? [] : [{ key: s.key, label: label(s.key), a: s.text, b: other.text }]
  })
}
