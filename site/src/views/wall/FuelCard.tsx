// "Do we make it?": fuel needed to the stop in the driver's colour, the margin after it in green, amber, then red;
// then the last laps' fuel and energy against the target.
import { liters, percent, WAITING } from '../../format'
import { vePercent } from '../../engine/inputs'
import { fuelMargin, type MarginLevel } from '../../engine/stopWindow'
import type { WallData } from './useWall'

const TONE: Record<MarginLevel, { text: string; bg: string }> = {
  ok: { text: 'text-pos', bg: 'bg-pos' },
  low: { text: 'text-flag', bg: 'bg-flag' },
  out: { text: 'text-neg', bg: 'bg-neg' },
}

/** Laps shown as bars. */
const BAR_LAPS = 8

/** Bars cover the target plus or minus this share, so a few percent over it shows. */
const BAR_RANGE = 0.15

/** One bar per lap against a target line, or the average when no plan sets a target; over it in amber. */
function Bars({ label, testId, values, target, planned, unit }: { label: string; testId: string; values: { lap: number; v: number }[]; target: number; planned: boolean; unit: (v: number) => string }) {
  const lo = target * (1 - BAR_RANGE)
  const h = (v: number) => `${Math.min(100, Math.max(4, ((v - lo) / (target * 2 * BAR_RANGE)) * 100))}%`
  return (
    <div className="mt-3">
      <div className="flex justify-between text-xs text-fg-3"><span>{label}</span><span>{planned ? 'objectif' : 'moyenne'} {unit(target)}</span></div>
      <div className="relative mt-1 flex h-10 items-end gap-1">
        <i className="absolute inset-x-0 border-t border-dashed border-fg-2" style={{ bottom: h(target) }} aria-hidden />
        {values.map((x) => (
          <i key={x.lap} data-testid={testId} title={`Tour ${x.lap} : ${unit(x.v)}`}
            className={`glide grow flex-1 rounded-t-sm ${x.v > target ? 'bg-flag' : 'bg-pos/70'}`} style={{ height: h(x.v) }} />
        ))}
      </div>
    </div>
  )
}

export function FuelCard({ wall }: { wall: WallData }) {
  const { state, planned, plan, data, input, current, next } = wall
  const fuelL = state.car?.fuel_l ?? null
  const cons = data.activeFuelCons
  const capacity = state.car?.fuel_capacity_l || plan.race.tank_l
  const stopLap = next?.startLap ?? data.totalLaps
  const m = planned && fuelL !== null && cons > 0 ? fuelMargin({ fuelL, fuelPerLap: cons, lapsToStop: Math.max(0, stopLap - input.currentLap) }) : null
  const recent = state.laps.filter((l) => !l.pit_lap).slice(-BAR_LAPS)
  const fuelBars = recent.flatMap((l) => (l.fuel_used == null ? [] : [{ lap: l.lap, v: l.fuel_used }]))
  const veBars = data.activeVECons > 0 ? recent.flatMap((l) => (vePercent(l.ve_used) == null ? [] : [{ lap: l.lap, v: vePercent(l.ve_used)! }])) : []
  const fuelTarget = plan.target?.fuel_per_lap ?? data.fuelSaving?.fuelTarget ?? data.targetFuelCons
  const veTarget = (plan.target?.ve_per_lap || data.fuelSaving?.veTarget) ?? data.targetVECons
  const pct = (l: number) => `${Math.min(100, Math.max(0, (l / capacity) * 100))}%`
  return (
    <section data-testid="fuel" className="nmfs-panel px-5 py-4">
      <div className="flex justify-between">
        <span className="text-xs text-fg-3">Carburant</span>
        <span className="font-mono font-bold">{liters(fuelL)}{fuelL !== null && cons > 0 && ` · ${(fuelL / cons).toFixed(1)} tours`}</span>
      </div>
      {m ? (
        <>
          <div className="relative my-2 h-2 overflow-hidden rounded-full bg-ink-raised">
            <i className="glide absolute inset-y-0 left-0" style={{ width: pct(Math.min(m.toStopL, fuelL!)), backgroundColor: current?.driver.color }} />
            {m.marginL > 0 && <i className={`glide absolute inset-y-0 ${TONE[m.level].bg}`} style={{ left: pct(m.toStopL), width: pct(m.marginL) }} />}
          </div>
          <div className="flex justify-between text-xs text-fg-3">
            <span>{liters(m.toStopL)} {next ? `jusqu'au ${next.startLap}` : "jusqu'à l'arrivée"}</span>
            <span className={TONE[m.level].text}>marge {m.marginLaps.toFixed(1)} tours</span>
          </div>
        </>
      ) : planned && <p className="mt-2 text-xs text-fg-3">{WAITING}</p>}
      {fuelBars.length > 0 && fuelTarget > 0 && <Bars label="Carburant par tour" testId="fuel-bar" values={fuelBars} target={fuelTarget} planned={planned} unit={(v) => liters(v, 2)} />}
      {veBars.length > 0 && veTarget > 0 && <Bars label="Énergie par tour" testId="ve-bar" values={veBars} target={veTarget} planned={planned} unit={(v) => percent(v, 1)} />}
    </section>
  )
}
