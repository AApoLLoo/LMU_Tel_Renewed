// "Do we make it?": fuel needed to the stop in the driver's colour, the margin after it in green, amber, then red.
import { liters, WAITING } from '../../format'
import { fuelMargin, type MarginLevel } from '../../engine/stopWindow'
import type { WallData } from './useWall'

const TONE: Record<MarginLevel, { text: string; bg: string }> = {
  ok: { text: 'text-pos', bg: 'bg-pos' },
  low: { text: 'text-flag', bg: 'bg-flag' },
  out: { text: 'text-neg', bg: 'bg-neg' },
}

export function FuelCard({ wall }: { wall: WallData }) {
  const { state, plan, data, input, current, next } = wall
  const fuelL = state.car?.fuel_l ?? null
  const cons = data.activeFuelCons
  const capacity = state.car?.fuel_capacity_l || plan.race.tank_l
  const stopLap = next?.startLap ?? data.totalLaps
  const m = fuelL !== null && cons > 0 ? fuelMargin({ fuelL, fuelPerLap: cons, lapsToStop: Math.max(0, stopLap - input.currentLap) }) : null
  const pct = (l: number) => `${Math.min(100, Math.max(0, (l / capacity) * 100))}%`
  return (
    <section data-testid="fuel" className="rounded-[14px] border border-line bg-ink-card px-5 py-4">
      <div className="flex justify-between">
        <span className="text-xs text-fg-3">Carburant</span>
        <span className="font-mono font-medium">{liters(fuelL)}{fuelL !== null && cons > 0 && ` · ${(fuelL / cons).toFixed(1)} tours`}</span>
      </div>
      {m ? (
        <>
          <div className="relative my-2 h-2 overflow-hidden rounded-full bg-ink-raised">
            <i className="absolute inset-y-0 left-0" style={{ width: pct(Math.min(m.toStopL, fuelL!)), backgroundColor: current?.driver.color }} />
            {m.marginL > 0 && <i className={`absolute inset-y-0 ${TONE[m.level].bg}`} style={{ left: pct(m.toStopL), width: pct(m.marginL) }} />}
          </div>
          <div className="flex justify-between text-xs text-fg-3">
            <span>{liters(m.toStopL)} {next ? `jusqu'au ${next.startLap}` : "jusqu'à l'arrivée"}</span>
            <span className={TONE[m.level].text}>marge {m.marginLaps.toFixed(1)} tours</span>
          </div>
        </>
      ) : <p className="mt-2 text-xs text-fg-3">{WAITING}</p>}
    </section>
  )
}
