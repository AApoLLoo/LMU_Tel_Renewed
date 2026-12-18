// Each stint against what the plan expected of it when it started: pace, fuel, energy, stop, and what the gap cost.
import type { LapRecord, Stint as StintRun } from '../protocol'
import type { FrozenStint, RacePlan } from '../strategy/plan'
import { vePercent } from './inputs'
import { median } from './rivals'
import { stintBounds } from './stintTimes'
import type { StrategyData, StrategyInput } from './strategyEngine'
import { tyreWear, wearFromLaps } from './tyreWear'

/** The plan of the stint being driven, to freeze now: null when it already is, or before a lap is timed. */
export function frozenNow(p: {
  plan: RacePlan; session: string | null; data: StrategyData; input: StrategyInput; runs: StintRun[]; lapKnown: boolean
}): { index: number; stint: FrozenStint } | null {
  const { plan, session, data, input } = p
  const current = data.stints.find((s) => s.isCurrent)
  if (!session || !current || !current.driverId || !p.lapKnown || data.activeLapTime <= 0) return null
  if (plan.frozen.session === session && plan.frozen.stints[current.id]) return null
  // The current stint counts the laps left from here: add those already run, for a page opened mid-stint.
  const done = Math.max(0, input.currentLap - stintBounds(current, p.runs).from)
  return {
    index: current.id,
    stint: {
      driver: current.driverId,
      laps: done + current.lapsCount,
      lapTime: data.activeLapTime,
      fuelPerLap: data.targetFuelCons,
      vePerLap: data.targetVECons,
      stopS: data.stints.find((s) => s.isNext)?.stopS ?? null,
    },
  }
}

export interface LapLine {
  lap: number
  timeS: number | null
  /** Against the frozen pace; null without a plan. */
  deltaS: number | null
  fuelL: number | null
  invalid: boolean
  pit: boolean
}

export interface StintReview {
  index: number
  running: boolean
  driver: string
  plan: FrozenStint | null
  laps: number
  /** Median of the valid laps away from the pits. */
  paceS: number | null
  bestS: number | null
  fuelPerLap: number | null
  /** %. */
  vePerLap: number | null
  /** Time stopped at the pit stop that ended the stint. */
  stopS: number | null
  wearPctPerLap: number | null
  invalid: number
  /** Seconds lost (> 0) or gained against the plan: pace over the laps run, plus the stop. */
  balanceS: number | null
  lapLines: LapLine[]
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

export function reviewStints(p: { runs: StintRun[]; laps: LapRecord[]; plan: RacePlan; session: string | null; currentIndex: number }): StintReview[] {
  const frozen = p.session && p.plan.frozen.session === p.session ? p.plan.frozen.stints : {}
  return p.runs.map((run, index) => {
    const laps = p.laps.filter((l) => l.lap >= run.first_lap && l.lap <= run.last_lap)
    const plan = frozen[index] ?? null
    const running = index === p.currentIndex
    const clean = laps.filter((l) => !l.pit_lap)
    const timed = clean.filter((l) => !l.invalidated && l.lap_time !== null && l.lap_time > 0).map((l) => l.lap_time!)
    const paceS = median(timed)
    const last = laps[laps.length - 1]
    const stopS = !running && last?.pit_lap ? last.stationary_s : null
    // Off the pit laps: new tyres put on at the stop would read as a new set.
    const perLap = tyreWear(wearFromLaps(clean))?.perLap.filter((w): w is number => w !== null) ?? []
    const wear = mean(perLap)
    const balanceS = plan && paceS !== null
      ? (paceS - plan.lapTime) * run.laps + (stopS !== null && plan.stopS !== null ? stopS - plan.stopS : 0)
      : null
    return {
      index, running, driver: run.driver, plan, laps: run.laps, paceS,
      bestS: timed.length ? Math.min(...timed) : null,
      fuelPerLap: mean(clean.flatMap((l) => (l.fuel_used !== null && l.fuel_used > 0 ? [l.fuel_used] : []))),
      vePerLap: mean(clean.flatMap((l) => (l.ve_used !== null && l.ve_used > 0 ? [vePercent(l.ve_used)!] : []))),
      stopS,
      wearPctPerLap: wear === null ? null : wear * 100,
      invalid: laps.filter((l) => l.invalidated).length,
      balanceS,
      lapLines: laps.map((l) => ({
        lap: l.lap, timeS: l.lap_time, deltaS: plan && l.lap_time !== null ? l.lap_time - plan.lapTime : null,
        fuelL: l.fuel_used, invalid: l.invalidated, pit: l.pit_lap,
      })),
    }
  })
}
