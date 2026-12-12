// The next stop as a countdown: one box per lap of the stint, then the stop sheet in one line.
import type { ReactNode } from 'react'
import { PIT_LANE_LOSS } from '../../engine/constants'
import { nextStopFuel, pitTimeSeconds } from '../../engine/inputs'
import { pitLaneLoss } from '../../engine/pitLane'
import { tyreChange } from '../../engine/pitStop'
import { lastPossibleLap } from '../../engine/stopWindow'
import { liters, trackTime, WAITING } from '../../format'
import type { WallData } from './useWall'

function Item({ label, children }: { label: string; children: ReactNode }) {
  return <div><div className="text-xs text-fg-3">{label}</div><div className="font-medium">{children}</div></div>
}

export function NextStop({ wall }: { wall: WallData }) {
  const { state, plan, data, input, current, next } = wall
  const lap = input.currentLap
  const last = lastPossibleLap({ currentLap: lap, fuelL: state.car?.fuel_l ?? null, fuelPerLap: data.activeFuelCons, veFraction: state.car?.ve_fraction ?? null, vePerLapPct: data.activeVECons })
  const run = current && wall.span(current)
  const total = run ? run.to - run.from : 0
  const done = run ? Math.min(total, Math.max(0, lap - run.from)) : 0
  const stop = next?.stopS ?? pitTimeSeconds(state.env)
  const lane = pitLaneLoss(state.laps, state.averages.lap_time) ?? PIT_LANE_LOSS
  const fuel = next ? nextStopFuel(plan, state.car, next, data.activeFuelCons, lap) : null
  const tyres = next ? tyreChange(next.tyres) : 0
  const tod = state.field?.session.time_of_day_s
  return (
    <section data-testid="next-stop" className="rounded-[14px] border border-line bg-ink-card p-5">
      <div className="flex justify-between text-xs text-fg-3">
        <span>Prochain arrêt prévu</span>
        {last !== null && <span>dernier tour possible : {last}</span>}
      </div>
      {next ? (
        <h2 className="mt-1 text-[28px] font-medium leading-9">
          Tour {next.startLap}{' '}
          <span className="text-lg text-fg-2">· dans {Math.max(0, next.startLap - lap)} tours, vers {tod == null ? WAITING : trackTime(tod + (next.startLap - lap) * data.activeLapTime)}</span>
        </h2>
      ) : <h2 className="mt-1 text-lg text-fg-2">Pas d'autre arrêt prévu</h2>}
      {current && total > 0 && (
        <>
          <div role="img" aria-label={`${done} tours faits sur ${total}`} className="mt-3 flex gap-1">
            {Array.from({ length: total }, (_, i) => (
              <i key={i} className="h-3 flex-1 rounded-sm border" style={{ borderColor: current.driver.color, backgroundColor: i < done ? current.driver.color : 'transparent' }} />
            ))}
          </div>
          <div className="mt-1 text-xs text-fg-3">Relais de {current.driverId} : {done} tours faits sur {total}</div>
        </>
      )}
      {next && (
        <div className="mt-4 grid grid-cols-4 gap-3">
          <Item label="Monte"><span className="mr-1.5 inline-block size-2 rounded-full" style={{ backgroundColor: next.driver.color }} />{next.driverId || WAITING}</Item>
          <Item label="Carburant"><span className="font-mono">{fuel === null ? WAITING : `+${liters(fuel, 0)}`}</span></Item>
          <Item label="Pneus">{tyres === 0 ? 'aucun' : `${tyres} pneus`}</Item>
          <Item label="Arrêt + voie"><span className="font-mono">{stop == null ? WAITING : `${stop.toFixed(0)} + ${lane.toFixed(0)} s`}</span></Item>
        </div>
      )}
      {data.activeVECons > 0 && next?.virtualEnergy && <div className="mt-2 text-xs text-fg-3">Énergie du relais : {next.virtualEnergy}</div>}
    </section>
  )
}
