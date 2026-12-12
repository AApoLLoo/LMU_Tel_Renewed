// Muret (provisional until the pit wall redesign): race timeline, calls and the next stop.
import { useDashboard } from '../dashboard/context'
import { calculateCautionPit } from '../engine/cautionPit'
import { PIT_LANE_LOSS } from '../engine/constants'
import { cautionInputs, nextStopFuel, pitTimeSeconds, rainInputs, strategyInputs } from '../engine/inputs'
import { pitLaneLoss } from '../engine/pitLane'
import { calculateRainCall } from '../engine/rainCall'
import { calculateStrategy } from '../engine/strategyEngine'
import { trackLimits } from '../engine/trackLimits'
import { liters, seconds, WAITING } from '../format'
import { useSampled } from '../live/useLive'
import { useStrategy } from '../strategy/useStrategy'
import { useNow } from '../useNow'
import { Card } from '../ui/Card'
import { Stat } from '../ui/Stat'
import { CautionPitCard, OneStopLessCard, PitExitCard, RainCallCard, TrackLimitsCard } from './strategy/AlertCards'

export default function WallView() {
  const { store, members, editStrategy } = useDashboard()
  const state = useSampled(store)
  const now = useNow(30_000)
  const { plan } = useStrategy(store, editStrategy)
  const teamInfo = { members }
  const input = strategyInputs(state, plan, teamInfo)
  const data = input ? calculateStrategy(input) : null

  if (!data || !input) {
    return <Card title="Muret"><p className="text-fg-2">En attente des données du bridge : le plan se calcule dès qu'une voiture roule.</p></Card>
  }

  const firstLap = state.averages.lap_time !== null
  const race = input.sessionMode === 'RACE'
  const next = data.stints.find((s) => s.isNext)
  const showEnergy = data.activeVECons > 0
  const caution = cautionInputs(state, plan, teamInfo)
  const cautionCall = caution ? calculateCautionPit(caution) : undefined
  const rain = rainInputs(state)
  const rainCall = rain ? calculateRainCall(rain) : undefined
  const session = state.field?.session
  const tl = trackLimits(state.car?.track_limits_steps, session?.track_limits_steps_per_point, session?.track_limits_steps_per_penalty)
  const lane = pitLaneLoss(state.laps, state.averages.lap_time)
  const remaining = session?.remaining_s ?? null
  const finish = remaining !== null
    ? new Date(now + remaining * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    : WAITING

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-[14px] border border-line bg-ink-card p-3">
        <div className="flex h-2 overflow-hidden rounded-full bg-ink-raised">
          {data.stints.filter((s) => !s.isDone).map((s) => (
            <div key={s.id} style={{ width: `${(s.lapsCount / Math.max(1, data.totalLaps - input.currentLap)) * 100}%`, backgroundColor: s.driver.color }} className={`h-full border-r border-black/50 ${s.isCurrent ? 'brightness-125' : 'opacity-80'}`} />
          ))}
        </div>
        <div className="mt-2 flex justify-between text-xs text-fg-2">
          <span>{session?.track ? `${session.track} · maintenant` : 'Maintenant'}</span>
          <span>Arrivée ≈ {finish}</span>
        </div>
      </div>
      <div data-testid="alerts" className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {cautionCall && <CautionPitCard call={cautionCall} />}
        <TrackLimitsCard tl={tl} />
        {firstLap && race && data.pitPrediction && <PitExitCard p={data.pitPrediction} />}
        {firstLap && data.fuelSaving && <OneStopLessCard s={data.fuelSaving} />}
        {rainCall && <RainCallCard call={rainCall} />}
        <Card className="shrink-0" title="Prochain arrêt" data-testid="next-stop">
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Carburant à ajouter" value={next ? `+${liters(nextStopFuel(plan, state.car, next, data.activeFuelCons, input.currentLap))}` : WAITING} />
            <Stat label="Temps d'arrêt" value={seconds(pitTimeSeconds(state.env))} />
            <Stat label="Temps calculé" value={seconds(next?.stopS)} />
            <Stat label={lane === null ? 'Voie des stands (défaut)' : 'Voie des stands (mesurée)'} value={seconds(lane ?? PIT_LANE_LOSS)} />
            {showEnergy && <Stat label="Énergie du relais" value={next?.virtualEnergy ?? WAITING} />}
            {next && <Stat label="Pilote" value={next.driverId || WAITING} />}
          </div>
        </Card>
      </div>
    </div>
  )
}
