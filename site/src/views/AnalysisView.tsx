// Analyse: pace, sectors, tyre degradation and wear, then the car's telemetry.
import { planHidden, useDashboard } from '../dashboard/context'
import { strategyInputs } from '../engine/inputs'
import { driverPace } from '../engine/driverPace'
import { driverSectors } from '../engine/sectors'
import { calculateStrategy } from '../engine/strategyEngine'
import { splitTyreStints } from '../engine/tyreDeg'
import { tyreShortfall, tyreWear, wearFromLaps } from '../engine/tyreWear'
import { useSampled } from '../live/useLive'
import { useStrategy } from '../strategy/useStrategy'
import CarTelemetry from './analysis/CarTelemetry'
import { DriverPaceCard, SectorsCard, TyreDegCard, TyreWearCard } from './strategy/AlertCards'

export default function AnalysisView() {
  const dashboard = useDashboard()
  const { store, members, editStrategy } = dashboard
  const state = useSampled(store)
  const { plan } = useStrategy(store, editStrategy)
  const input = strategyInputs(state, plan, { members })
  const data = input ? calculateStrategy(input) : null
  const wear = tyreWear(wearFromLaps(state.laps))
  return (
    <div className="enter flex flex-col gap-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <DriverPaceCard rows={driverPace(state.laps)} />
        <SectorsCard rows={driverSectors(state.laps)} />
        <TyreDegCard stints={splitTyreStints(state.laps, state.car?.tyres.compound[0] ?? null)} />
        <TyreWearCard wear={wear} shortfall={data && input && !planHidden(dashboard) ? tyreShortfall(wear?.lapsLeft ?? null, data.stints, input.currentLap) : null} />
      </div>
      <CarTelemetry />
    </div>
  )
}
