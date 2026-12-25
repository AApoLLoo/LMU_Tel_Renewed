// "What if we stop?": the planned stop as a countdown and its sheet, then where we come out stopping this lap, the next or the one after.
import type { ReactNode } from 'react'
import { PIT_LANE_LOSS } from '../../engine/constants'
import { nextStopFuel, pitTimeSeconds } from '../../engine/inputs'
import { tyreChange } from '../../engine/pitStop'
import { lastPossibleLap } from '../../engine/stopWindow'
import { carClass } from '../../classes'
import type { WhatIf as Option } from '../../engine/pitWhatIf'
import { liters, trackTime, WAITING } from '../../format'
import type { WallData } from './useWall'

function Item({ label, children }: { label: string; children: ReactNode }) {
  return <div><div className="text-xs text-fg-3">{label}</div><div className="font-medium">{children}</div></div>
}

const WHEN = ['Ce tour', 'Au prochain', 'Dans 2 tours']
const signed = (g: number) => `${g > 0 ? '+' : '−'}${Math.abs(g).toFixed(0)} s`

/** `fuel`: litres to add; undefined when no plan says how far to go. */
function OptionColumn({ title, option, fuel }: { title: string; option: Option | null; fuel: number | null | undefined }) {
  return (
    <div data-testid="what-if-option" className="rounded-lg bg-ink-raised px-3 py-2">
      <div className="text-xs text-fg-3">{title}</div>
      {option ? (
        <>
          <div className="font-mono text-lg font-bold">P{option.position}</div>
          <div className="text-xs text-fg-2">{option.classPosition}ᵉ de la classe</div>
          <ul className="mt-1 space-y-0.5 text-xs">
            {option.around.map((c) => (
              <li key={c.name} className="flex justify-between gap-2">
                <span className="min-w-0 truncate" title={c.name}><span className="mr-1 inline-block size-1.5 rounded-full" style={{ backgroundColor: carClass(c.cls).color }} />{c.name}</span>
                <span className="whitespace-nowrap font-mono text-fg-2">{signed(c.gapS)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : <div className="text-fg-2">{WAITING}</div>}
      {fuel !== undefined && <div className="mt-1 font-mono text-xs text-fg-3">{fuel === null ? WAITING : `+${liters(fuel, 0)}`}</div>}
    </div>
  )
}

export function WhatIf({ wall }: { wall: WallData }) {
  const { state, planned, plan, data, input, current, next } = wall
  const lap = input.currentLap
  const last = lastPossibleLap({ currentLap: lap, fuelL: state.car?.fuel_l ?? null, fuelPerLap: data.activeFuelCons, veFraction: state.car?.ve_fraction ?? null, vePerLapPct: data.activeVECons })
  const run = current && wall.span(current)
  const total = run ? run.to - run.from : 0
  const done = run ? Math.min(total, Math.max(0, lap - run.from)) : 0
  const stop = next?.stopS ?? pitTimeSeconds(state.env)
  const lane = input.pitLaneLoss ?? PIT_LANE_LOSS
  const fuel = next ? nextStopFuel(plan, state.car, next, data.activeFuelCons, lap) : null
  const tyres = next ? tyreChange(next.tyres) : 0
  const tod = state.field?.session.time_of_day_s
  return (
    <section data-testid="what-if" className="nmfs-panel p-5">
      <div className="flex justify-between text-xs text-fg-3">
        <span>Et si on rentre ?{planned && ' · prochain arrêt prévu'}</span>
        {last !== null && <span>dernier tour possible : {last}</span>}
      </div>
      {!planned ? null : next ? (
        <h2 className="mt-1 text-[28px] font-bold italic leading-9">
          Tour {next.startLap}{' '}
          <span className="text-lg text-fg-2">· dans {Math.max(0, next.startLap - lap)} tours, vers {tod == null ? WAITING : trackTime(tod + (next.startLap - lap) * data.activeLapTime)}</span>
        </h2>
      ) : <h2 className="mt-1 text-lg text-fg-2">Pas d'autre arrêt prévu</h2>}
      {planned && current && total > 0 && (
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
      <div className="mt-4 grid grid-cols-3 gap-2">
        {wall.lap.whatIfs.map((o, k) => (
          // Stopping earlier makes the next stint longer: the fuel to add is for the laps from there to the plan's next change.
          <OptionColumn key={k} title={WHEN[k]!} option={o}
            fuel={!planned ? undefined : next ? nextStopFuel(plan, state.car, { id: next.id, startLap: lap + k, lapsCount: next.endLap - (lap + k) }, data.activeFuelCons, lap) : null} />
        ))}
      </div>
      <p className="mt-1 text-xs text-fg-3">Écarts à la sortie des stands. Un rival dont l’arrêt probable tombe avant compte avec son arrêt.</p>
    </section>
  )
}
