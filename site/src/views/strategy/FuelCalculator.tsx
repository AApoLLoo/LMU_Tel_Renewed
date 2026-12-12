// Fuel to the flag: what the remaining time needs, and what fits in the tank now.
import { liters, WAITING } from '../../format'
import { raceSettings } from '../../engine/inputs'
import { stopsFor } from '../../engine/strategyEngine'
import type { LiveState } from '../../live/store'
import type { RacePlan } from '../../strategy/plan'
import { Card } from '../../ui/Card'
import { Stat } from '../../ui/Stat'

export function FuelCalculator({ state, plan }: { state: LiveState; plan: RacePlan }) {
  const remaining = state.field?.session.remaining_s ?? null
  const lapTime = state.averages.lap_time
  const fuel = state.car?.fuel_l ?? null
  const race = raceSettings(state, plan).values
  const tank = race.tank_l
  const cons = state.averages.fuel_per_lap ?? race.fuel_per_lap
  const ready = remaining !== null && lapTime !== null && lapTime > 0 && fuel !== null
  const laps = ready ? Math.ceil(remaining / lapTime) : null
  const need = laps !== null ? laps * cons : null
  const add = need !== null && fuel !== null ? Math.min(Math.max(0, tank - fuel), Math.max(0, need - fuel)) : null
  const stops = laps !== null && fuel !== null ? stopsFor(laps, fuel, tank, cons) : null
  return (
    <Card title="Calculateur de carburant" data-testid="fuel-calculator">
      {ready ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Tours restants" value={String(laps)} />
          <Stat label="Carburant jusqu'au drapeau" value={liters(need)} />
          <Stat label="À ajouter maintenant" value={add !== null ? `+${liters(add)}` : WAITING} tone="text-sky-300" />
          <Stat label="Arrêts carburant restants" value={stops !== null ? String(stops) : WAITING} />
        </div>
      ) : (
        <p className="text-sm text-slate-300">{state.car ? 'en attente du 1er tour' : 'en attente des données du bridge'}</p>
      )}
    </Card>
  )
}
