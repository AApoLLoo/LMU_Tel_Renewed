// Left column: who drives, who is next, and what the next stop needs.
import { useMemo } from 'react'
import { fraction, liters, seconds, WAITING } from '../format'
import { nextStopFuel, pitTimeSeconds, strategyInputs } from '../engine/inputs'
import { calculateStrategy } from '../engine/strategyEngine'
import { trackLimits } from '../engine/trackLimits'
import { useSampled } from '../live/useLive'
import { parsePlan } from '../strategy/plan'
import { Card } from '../ui/Card'
import { Stat } from '../ui/Stat'
import { useDashboard } from './context'


export function DriverColumn() {
  const { store, members } = useDashboard()
  const state = useSampled(store)
  const plan = useMemo(() => parsePlan(state.strategy.plan), [state.strategy.plan])
  const input = strategyInputs(state, plan, { members })
  const strategy = input ? calculateStrategy(input) : null
  const firstLapDone = state.averages.lap_time !== null
  const next = strategy?.stints.find((s) => s.isNext)
  const me = state.field?.vehicles.find((v) => v.is_player)
  const presence = state.presence.find((p) => p.user === state.activeDriver)
  const tl = trackLimits(state.car?.track_limits_steps, state.field?.session.track_limits_steps_per_point, state.field?.session.track_limits_steps_per_penalty)
  const pitFuel = next && strategy && input ? nextStopFuel(plan, state.car, next, strategy.activeFuelCons, input.currentLap) : null

  return (
    <div className="flex flex-col gap-3">
      <Card title="Pilote actuel" variant="info">
        <div className="truncate text-2xl font-bold uppercase italic text-white">{state.activeDriver ?? 'en attente du bridge'}</div>
        {presence && <div className="text-sm text-slate-300">{presence.in_game_name}</div>}
        <div className="mt-3 grid grid-cols-3 gap-2">
          <Stat label="Tours du stint" value={me?.stint_laps != null ? String(me.stint_laps) : WAITING} />
          <Stat label="Carburant" value={liters(state.car?.fuel_l)} />
          <Stat label="Énergie" value={fraction(state.car?.ve_fraction)} />
          {tl && <Stat label="Limites de piste" value={`${tl.points} / ${tl.threshold}`} tone={tl.level === 'urgent' ? 'text-red-300' : tl.level === 'warn' ? 'text-amber-300' : 'text-white'} />}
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
