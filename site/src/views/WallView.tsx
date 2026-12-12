// Muret: what the race engineer reads during the race. The calls column comes with the next task.
import { useDashboard } from '../dashboard/context'
import { calculateCautionPit } from '../engine/cautionPit'
import { cautionInputs, rainInputs } from '../engine/inputs'
import { calculateRainCall } from '../engine/rainCall'
import { trackLimits } from '../engine/trackLimits'
import { Card } from '../ui/Card'
import { CautionPitCard, OneStopLessCard, PitExitCard, RainCallCard, TrackLimitsCard } from './strategy/AlertCards'
import { FuelCard } from './wall/FuelCard'
import { GapsCard } from './wall/GapsCard'
import { NextStop } from './wall/NextStop'
import { RaceBlock } from './wall/RaceBlock'
import { useWall } from './wall/useWall'

export default function WallView() {
  const { members } = useDashboard()
  const wall = useWall()
  if (!wall) {
    return <Card title="Muret"><p className="text-fg-2">En attente des données du bridge : le plan se calcule dès qu'une voiture roule.</p></Card>
  }

  const { state, plan, data, input } = wall
  const teamInfo = { members }
  const firstLap = state.averages.lap_time !== null
  const race = input.sessionMode === 'RACE'
  const caution = cautionInputs(state, plan, teamInfo)
  const cautionCall = caution ? calculateCautionPit(caution) : undefined
  const rain = rainInputs(state)
  const rainCall = rain ? calculateRainCall(rain) : undefined
  const session = state.field?.session
  const tl = trackLimits(state.car?.track_limits_steps, session?.track_limits_steps_per_point, session?.track_limits_steps_per_penalty)

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)]">
        <RaceBlock wall={wall} />
        <NextStop wall={wall} />
        <div className="flex flex-col gap-4">
          <FuelCard wall={wall} />
          <GapsCard wall={wall} />
        </div>
      </div>
      <div data-testid="alerts" className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {cautionCall && <CautionPitCard call={cautionCall} />}
        <TrackLimitsCard tl={tl} />
        {firstLap && race && data.pitPrediction && <PitExitCard p={data.pitPrediction} />}
        {firstLap && data.fuelSaving && <OneStopLessCard s={data.fuelSaving} />}
        {rainCall && <RainCallCard call={rainCall} />}
      </div>
    </div>
  )
}
