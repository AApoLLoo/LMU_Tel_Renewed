// Left column: who drives, who is next, and what the next stop needs.
import { useMemo } from 'react'
import { fraction, liters, seconds, WAITING } from '../format'
import { fuelToAdd, pitTimeSeconds, strategyInputs } from '../engine/inputs'
import { calculateStrategy } from '../engine/strategyEngine'
import { useLive } from '../live/useLive'
import { parsePlan } from '../strategy/plan'
import { Card } from '../ui/Card'
import { useDashboard } from './context'

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-white/5 bg-slate-900/70 p-2">
      <div className="text-xs text-slate-400">{label}</div>
      <div className="font-mono text-lg font-bold text-white">{value}</div>
    </div>
  )
}

export function DriverColumn() {
  const { store, team, members } = useDashboard()
  // shortcut: reads the whole state, so it re-renders on every car packet (20 Hz); split by slice if it shows in profiling
  const state = useLive(store, (s) => s)
  const plan = useMemo(() => parsePlan(state.strategy.plan), [state.strategy.plan])
  const input = strategyInputs(state, plan, { carCategory: team.carCategory, members })
  const strategy = input ? calculateStrategy(input) : null
  const firstLapDone = state.averages.lap_time !== null
  const next = strategy?.stints.find((s) => s.isNext)
  const me = state.field?.vehicles.find((v) => v.is_player)
  const presence = state.presence.find((p) => p.user === state.activeDriver)
  const pitFuel = next ? fuelToAdd(plan, state.car, next.id) : null

  return (
    <div className="flex flex-col gap-3">
      <Card title="Pilote actuel" variant="info">
        <div className="truncate text-2xl font-bold uppercase italic text-white">{state.activeDriver ?? 'en attente du bridge'}</div>
        {presence && <div className="text-sm text-slate-300">{presence.in_game_name}</div>}
        <div className="mt-3 grid grid-cols-3 gap-2">
          <Stat label="Tours du stint" value={me?.stint_laps != null ? String(me.stint_laps) : WAITING} />
          <Stat label="Carburant" value={liters(state.car?.fuel_l)} />
          <Stat label="Énergie" value={fraction(state.car?.ve_fraction)} />
        </div>
      </Card>
      <Card title="Pilote suivant">
        <div className="truncate text-xl font-bold text-white">{next ? next.driverId || WAITING : 'en attente des données'}</div>
      </Card>
      <Card title="Race Engineer">
        {firstLapDone ? (
          <div className="grid grid-cols-3 gap-2">
            <Stat label="Pit fuel" value={pitFuel !== null ? `+${liters(pitFuel)}` : WAITING} />
            <Stat label="Pit time" value={seconds(pitTimeSeconds(state.env))} />
            <Stat label="VE cible" value={strategy && strategy.targetVECons > 0 ? `${strategy.targetVECons.toFixed(1)} %/tour` : WAITING} />
          </div>
        ) : (
          <div className="text-sm text-slate-300">en attente du 1er tour</div>
        )}
      </Card>
    </div>
  )
}
