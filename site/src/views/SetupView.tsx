// The car's setup as the garage has it: each setting with its range, then the tyres and the usage the game expects.
import { useDashboard } from '../dashboard/context'
import { tyreWear, wearFromLaps } from '../engine/tyreWear'
import { celsius, liters, percent, WAITING } from '../format'
import { useSampled } from '../live/useLive'
import type { Env, SetupValue } from '../protocol'
import { Card } from '../ui/Card'
import { Stat } from '../ui/Stat'

/** Settings of the whole car, by the game's name without its VM_ prefix. */
const GROUPS: { title: string; names: Record<string, string> }[] = [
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
const WHEELS = [['FL', 'Avant gauche'], ['FR', 'Avant droit'], ['RL', 'Arrière gauche'], ['RR', 'Arrière droit']] as const
const WHEEL_NAMES: Record<string, string> = {
  COMPOUND: 'Gomme', PRESSURE: 'Pression', CAMBER: 'Carrossage', TOE: 'Pincement', SPRING: 'Ressort', RIDEHEIGHT: 'Hauteur de caisse', PACKERS: 'Cales',
  SLOWBUMP: 'Compression lente', SLOWREBOUND: 'Détente lente', FASTBUMP: 'Compression rapide', FASTREBOUND: 'Détente rapide',
}
const order = Object.keys(WHEEL_NAMES)
const rank = (name: string) => (order.includes(name) ? order.indexOf(name) : order.length)
/** A setting this page does not know: the game's own name, readable. */
const plain = (key: string) => { const s = key.replace(/^[VW]M_/, '').replaceAll('_', ' ').toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1) }

/** The game's text, and where the setting stands between its two ends. */
function Value({ s }: { s: SetupValue }) {
  return (
    <>
      <span className="block font-mono text-fg-1">{s.text}</span>
      <span aria-hidden className="my-1 block h-1 rounded-full bg-ink-raised"><span className="block h-1 rounded-full bg-us" style={{ width: `${((s.value - s.min) / (s.max - s.min)) * 100}%` }} /></span>
      <span className="block text-xs text-fg-3">cran {s.value}, de {s.min} à {s.max}</span>
    </>
  )
}

function CarSettings({ title, settings }: { title: string; settings: { label: string; s: SetupValue }[] }) {
  return (
    <Card title={title}>
      <ul className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
        {settings.map(({ label, s }) => <li key={s.key}><span className="block text-xs text-fg-2">{label}</span><Value s={s} /></li>)}
      </ul>
    </Card>
  )
}

function WheelSettings({ setup }: { setup: SetupValue[] }) {
  const rows = new Map<string, Map<string, SetupValue>>()
  for (const s of setup) {
    const [, name, wheel] = /^WM_(.+)-W_(FL|FR|RL|RR)$/.exec(s.key) ?? []
    if (name && wheel) rows.set(name, (rows.get(name) ?? new Map<string, SetupValue>()).set(wheel, s))
  }
  if (!rows.size) return null
  return (
    <Card title="Roues et suspension" className="lg:col-span-2">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead className="border-b border-line text-xs text-fg-2">
            <tr><th className="py-1 pr-4 text-left">Réglage</th>{WHEELS.map(([id, name]) => <th key={id} className="px-3 py-1 text-left">{name}</th>)}</tr>
          </thead>
          <tbody>
            {[...rows].sort(([a], [b]) => rank(a) - rank(b)).map(([name, wheels]) => (
              <tr key={name} className="border-b border-line align-top">
                <th scope="row" className="py-2 pr-4 text-left font-medium text-fg-2">{WHEEL_NAMES[name] ?? plain(name)}</th>
                {WHEELS.map(([id]) => { const s = wheels.get(id); return <td key={id} className="min-w-32 px-3 py-2">{s ? <Value s={s} /> : WAITING}</td> })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

function Tyres({ env, wear }: { env: Env; wear: number | null }) {
  const stock = env.tyres_new === null ? WAITING : env.tyres_available === null ? String(env.tyres_new) : `${env.tyres_new} sur ${env.tyres_available}`
  return (
    <Card title="Pneus et consommation" data-testid="tyres" className="lg:col-span-2">
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <Stat label="Pneus neufs" value={stock} />
        <Stat label="Carburant prévu par tour" value={liters(env.expected_fuel_per_lap, 2)} />
        <Stat label="Énergie prévue par tour" value={percent(env.expected_ve_per_lap, 1)} />
        <Stat label="Usure mesurée par tour" value={wear === null ? WAITING : percent(wear * 100, 1)} />
        {(env.compounds ?? []).map((c) => <Stat key={c.name} label={`${c.name} : température idéale`} value={celsius(c.optimal_c)} />)}
      </div>
      <p className="mt-3 text-xs text-fg-3">L'usure vient de tes tours sur le train monté, au pneu qui s'use le plus : le jeu donne la même valeur fixe pour toutes les gommes.</p>
    </Card>
  )
}

export default function SetupView() {
  const { env, laps } = useSampled(useDashboard().store)
  if (!env) return <Card title="Setup"><p className="text-sm text-fg-2">Les réglages arrivent dès que tu entres au garage : entre au garage dans le jeu.</p></Card>
  const setup = env.setup ?? [] // a server older than the setup
  const car = setup.filter((s) => !/^WM_.+-W_/.test(s.key))
  const known = new Set(GROUPS.flatMap((g) => Object.keys(g.names)))
  const groups = [
    ...GROUPS.map((g) => ({ title: g.title, settings: car.flatMap((s) => { const label = g.names[s.key.replace(/^VM_/, '')]; return label ? [{ label, s }] : [] }) })),
    { title: 'Autres réglages', settings: car.filter((s) => !known.has(s.key.replace(/^VM_/, ''))).map((s) => ({ label: plain(s.key), s })) },
  ].filter((g) => g.settings.length)
  const perLap = tyreWear(wearFromLaps(laps))?.perLap.filter((w): w is number => w !== null) ?? []
  return (
    <div className="enter grid items-start gap-4 lg:grid-cols-2">
      <Tyres env={env} wear={perLap.length ? Math.max(...perLap) : null} />
      {!setup.length && <Card title="Réglages" className="lg:col-span-2"><p className="text-sm text-fg-2">Le jeu n'a pas encore donné les réglages : entre au garage.</p></Card>}
      {groups.map((g) => <CarSettings key={g.title} {...g} />)}
      <WheelSettings setup={setup} />
    </div>
  )
}
