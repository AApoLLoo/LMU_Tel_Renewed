// Telemetry of the car in the team's hands: redrawn on car packets only.
import { useDashboard } from '../../dashboard/context'
import { playerClass } from '../../engine/inputs'
import { isHybridCategory } from '../../engine/strategyEngine'
import { celsius, fraction, kmh, kpa, liters, percent, WAITING } from '../../format'
import { useLive } from '../../live/useLive'
import type { Car } from '../../protocol'
import { TYRE_WINDOW_C } from '../../engine/trends'
import { Card } from '../../ui/Card'
import { Stat } from '../../ui/Stat'

const WHEELS = ['AVG', 'AVD', 'ARG', 'ARD']
const MOTOR_STATE = ['indisponible', 'inactif', 'propulsion', 'recharge']

// Against the ideal the game gives for this car's tyre, which changes with the class and the compound.
const tyreTempColor = (t: number | null, optimal: number | null) =>
  t === null || optimal === null ? 'text-fg-1'
    : Math.abs(t - optimal) <= TYRE_WINDOW_C ? 'text-pos' : t > optimal ? 'text-neg' : 'text-rain'
const wearColor = (w: number | null) => (w === null ? 'bg-ink-hover' : w > 0.8 ? 'bg-pos' : w > 0.5 ? 'bg-flag' : w > 0.3 ? 'bg-flag' : 'bg-neg')
const compoundColor = (c: string | null) => {
  const u = (c ?? '').toUpperCase()
  return u.includes('SOFT') ? 'text-neg border-neg/50' : u.includes('MEDIUM') ? 'text-flag border-flag/50'
    : u.includes('HARD') ? 'text-fg-1 border-white/50' : /WET|RAIN|INTER/.test(u) ? 'text-rain border-rain/50' : 'text-fg-2 border-line'
}

function Tyre({ car, i }: { car: Car; i: number }) {
  // The carcass, not the surface: that one cools by 30 °C on every straight.
  const temp = car.tyres.carcass_c[i] ?? null
  const optimal = car.tyres.optimal_c?.[i] ?? null
  const wear = car.tyres.wear[i] ?? null
  const compound = car.tyres.compound[i] ?? null
  return (
    <div data-testid={`tyre-${i}`} className="flex flex-col gap-1 rounded-[9px] bg-ink-raised p-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-fg-2">{WHEELS[i]}</span>
        {compound && <span className={`rounded border px-1.5 text-xs font-bold ${compoundColor(compound)}`}>{compound}</span>}
      </div>
      <div className={`font-mono text-2xl font-bold ${tyreTempColor(temp, optimal)}`} title="Température de la carcasse">{celsius(temp)}</div>
      <div className="flex justify-between text-sm text-fg-2"><span>Idéale</span><span className="font-mono text-fg-1">{celsius(optimal)}</span></div>
      <div className="flex justify-between text-sm text-fg-2"><span>Surface</span><span className="font-mono text-fg-1">{celsius(car.tyres.surface_c[i])}</span></div>
      <div className="flex justify-between text-sm text-fg-2"><span>Pression</span><span className="font-mono text-fg-1">{kpa(car.tyres.pressure_kpa[i])}</span></div>
      <div className="flex justify-between text-sm text-fg-2"><span>Usure</span><span className="font-mono text-fg-1">{fraction(wear)}</span></div>
      <div className="h-1.5 overflow-hidden rounded bg-ink-raised"><div className={`glide h-full ${wearColor(wear)}`} style={{ width: `${(wear ?? 0) * 100}%` }} /></div>
      <div className="flex justify-between text-sm text-fg-2"><span>Frein</span><span className="font-mono text-fg-1">{celsius(car.brakes.temp_c[i])}</span></div>
      <div className="flex justify-between text-sm text-fg-2"><span>Usure frein</span><span className="font-mono text-fg-1">{fraction(car.brakes.wear[i])}</span></div>
      {(car.tyres.flat[i] || car.tyres.detached[i]) && <div className="text-sm font-bold text-neg">{car.tyres.detached[i] ? 'Roue détachée' : 'Crevaison'}</div>}
    </div>
  )
}

function Pedal({ label, value, color }: { label: string; value: number | null; color: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-20 text-xs font-bold text-fg-2">{label}</span>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-ink-raised"><div className={`h-full ${color}`} style={{ width: `${(value ?? 0) * 100}%` }} /></div>
    </div>
  )
}

const num = (v: number | null, suffix = '') => (v === null ? WAITING : `${v}${suffix}`)

export default function CarTelemetry() {
  const { store } = useDashboard()
  const car = useLive(store, (s) => s.car)
  const cls = useLive(store, playerClass)
  if (!car) return <Card title="Télémétrie"><p className="text-sm text-fg-2">en attente des données de la voiture : elles arrivent quand le pilote actif roule avec le bridge.</p></Card>

  const rpmPct = car.rpm !== null && car.max_rpm ? Math.min(100, (car.rpm / car.max_rpm) * 100) : 0
  const shift = rpmPct > 95
  const e = car.electronics
  const gear = car.gear === null ? WAITING : car.gear === -1 ? 'R' : car.gear === 0 ? 'N' : String(car.gear)
  const dents = car.damage.dents.filter((d) => d > 0).length
  // Only what the car has: an electric motor reports a state other than unavailable; energy goes with the class.
  const hasHybrid = (car.hybrid.motor_state ?? 0) > 0
  const usesEnergy = isHybridCategory(cls) || (car.ve_fraction ?? 0) > 0

  return (
    <div className="grid items-start gap-4 lg:grid-cols-12">
      <Card title="Pneus et freins" className="lg:col-span-4">
        <div className="grid grid-cols-2 gap-2">{[0, 1, 2, 3].map((i) => <Tyre key={i} car={car} i={i} />)}</div>
      </Card>

      <div className="flex flex-col gap-4 lg:col-span-5">
        <Card>
          <div className="relative h-10 overflow-hidden rounded-lg border border-line bg-ink-bg">
            <div className={`h-full ${shift ? 'bg-fg-1' : rpmPct > 85 ? 'bg-neg' : 'bg-pos'}`} style={{ width: `${rpmPct}%` }} />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 font-mono text-lg font-bold text-fg-1">{car.rpm === null ? WAITING : `${Math.round(car.rpm)} tr/min`}</span>
          </div>
          <div className="my-4 flex items-center justify-center gap-8">
            <div className="text-center">
              <div className="text-5xl font-semibold italic tabular-nums text-fg-1">{kmh(car.speed_kmh)}</div>
            </div>
            <div data-testid="gear" className={`flex h-24 w-24 items-center justify-center rounded-xl text-6xl font-bold ${shift ? 'bg-fg-1 text-ink-bg' : 'bg-ink-raised text-fg-1'}`}>{gear}</div>
          </div>
          <div className="flex flex-col gap-2">
            <Pedal label="Accélérateur" value={car.inputs.throttle} color="bg-pos" />
            <Pedal label="Frein" value={car.inputs.brake} color="bg-neg" />
            <Pedal label="Embrayage" value={car.inputs.clutch} color="bg-rain" />
            <div className="flex justify-between text-sm text-fg-2"><span>Volant</span><span className="font-mono text-fg-1">{car.inputs.steering === null ? WAITING : `${Math.round(car.inputs.steering * 100)} %`}</span></div>
          </div>
        </Card>
        <Card title="Électronique">
          <div className="grid grid-cols-3 gap-x-4 gap-y-3">
            <Stat label="TC" value={e.tc === null ? WAITING : `${e.tc}${e.tc_max !== null ? ` / ${e.tc_max}` : ''}`} tone={e.tc_active ? 'text-flag' : 'text-fg-1'} />
            <Stat label="TC slip" value={num(e.tc_slip)} />
            <Stat label="TC cut" value={num(e.tc_cut)} />
            <Stat label="ABS" value={e.abs === null ? WAITING : `${e.abs}${e.abs_max !== null ? ` / ${e.abs_max}` : ''}`} tone={e.abs_active ? 'text-flag' : 'text-fg-1'} />
            <Stat label="Motor map" value={num(e.motor_map)} />
            <Stat label="Brake migration" value={num(e.brake_migration)} />
            <Stat label="Répartition AR" value={fraction(car.brakes.rear_bias, 1)} />
            <Stat label="Anti-roulis AV / AR" value={e.anti_sway_front === null ? WAITING : `${e.anti_sway_front} / ${num(e.anti_sway_rear)}`} />
            <Stat label="Limiteur" value={e.speed_limiter_active ? 'actif' : 'non'} tone={e.speed_limiter_active ? 'text-flag' : 'text-fg-1'} />
          </div>
        </Card>
      </div>

      <div className="flex flex-col gap-4 lg:col-span-3">
        <Card title={usesEnergy ? 'Carburant et énergie' : 'Carburant'}>
          <div className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Stat label="Carburant" value={liters(car.fuel_l)} />
            {usesEnergy && <Stat label="Énergie" value={fraction(car.ve_fraction)} />}
          </div>
        </Card>
        {hasHybrid && <Card title="Hybride">
          <div className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Stat label="Batterie" value={fraction(car.hybrid.battery_fraction)} />
            <Stat label="Moteur" value={car.hybrid.motor_state === null ? WAITING : (MOTOR_STATE[car.hybrid.motor_state] ?? String(car.hybrid.motor_state))} />
            <Stat label="Temp. moteur élec." value={celsius(car.hybrid.motor_temp_c)} />
            <Stat label="Couple" value={car.hybrid.motor_torque_nm === null ? WAITING : `${Math.round(car.hybrid.motor_torque_nm)} N·m`} />
            <Stat label="Régénération" value={car.hybrid.regen_kw == null ? WAITING : `${Math.round(car.hybrid.regen_kw)} kW`} />
            <Stat label="Charge (SoC)" value={fraction(car.hybrid.soc)} />
            <Stat label="Lift and coast" value={percent(car.hybrid.lift_and_coast)} />
          </div>
        </Card>}
        <Card title="Moteur">
          <div className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Stat label="Huile" value={celsius(car.oil_temp_c)} />
            <Stat label="Eau" value={celsius(car.water_temp_c)} />
          </div>
        </Card>
        <Card title="Dégâts" variant={car.damage.overheating || dents > 0 ? 'alert' : 'default'}>
          <div className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Stat label="Aéro" value={fraction(car.damage.aero)} />
            <Stat label="Zones touchées" value={`${dents} / 8`} />
          </div>
          {car.damage.overheating && <p className="mt-2 text-sm font-bold text-neg">Surchauffe moteur</p>}
        </Card>
      </div>
    </div>
  )
}
