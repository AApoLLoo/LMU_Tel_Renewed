// The pit wall's one call into the engines: every block reads from what this returns.
import { isStale } from '../../dashboard/indicator'
import { planHidden, useDashboard } from '../../dashboard/context'
import { calculateCautionPit, type CautionPitCall } from '../../engine/cautionPit'
import { calculateDriveTime, type DriveTimeRow } from '../../engine/driveTime'
import { cautionInputs, driveInputs, rainInputs, strategyInputs } from '../../engine/inputs'
import { calculateRainCall, type RainCall } from '../../engine/rainCall'
import { calculateStrategy, type Stint, type StrategyData, type StrategyInput } from '../../engine/strategyEngine'
import { clockAtLap, intoLapSeconds, stintBounds } from '../../engine/stintTimes'
import { trackLimits } from '../../engine/trackLimits'
import type { Driver } from '../../engine/types'
import { tyreShortfall, tyreWear, wearFromLaps } from '../../engine/tyreWear'
import { useState } from 'react'
import { exitGaps, pitWhatIf, type WhatIf } from '../../engine/pitWhatIf'
import { classStintLaps, median, nextStop, rivalStints, threatOf, type NextStopGuess, type ThreatKind } from '../../engine/rivals'
import { pitLossSeconds } from '../../engine/strategyEngine'
import { tyreTrend, type TyreTrend } from '../../engine/trends'
import { useRaceHistory, type RaceHistory } from '../../live/history'
import type { FieldVehicle } from '../../protocol'
import type { LiveState } from '../../live/store'
import { useSampled } from '../../live/useLive'
import type { RacePlan } from '../../strategy/plan'
import { useStrategy } from '../../strategy/useStrategy'
import { useNow } from '../../useNow'

export interface Rival {
  v: FieldVehicle
  /** Seconds on track, > 0: ahead of us. */
  gapS: number
  lapsSinceStop: number | null
  stop: NextStopGuess | null
  threat: ThreatKind
}

/** What only changes once a lap: rivals, where we come out if we stop, tyre trends. */
export interface LapReading {
  /** One stop: pit lane plus time stopped. */
  pitLossS: number
  /** Class rivals, nearest first. */
  rivals: Rival[]
  /** Stopping this lap, the next one, and in two laps. */
  whatIfs: (WhatIf | null)[]
  tyres: TyreTrend[]
}

export interface WallData {
  state: LiveState
  /** False in a visit: their plan stays with them, so nothing here comes from one. */
  planned: boolean
  plan: RacePlan
  edit: ReturnType<typeof useStrategy>['edit']
  undo: () => void
  data: StrategyData
  input: StrategyInput
  current: Stint | undefined
  next: Stint | undefined
  history: RaceHistory
  driverColor: (user: string) => string
  /** Lap boundaries of a stint, (from, to]: the laps actually run for past and current stints, the plan's for the rest. */
  span: (s: Stint) => { from: number; to: number }
  /** Wall-clock time (ms) the stint's driver took or takes the car; null while the pace is unknown. */
  changeAt: (s: Stint) => number | null
  now: number
  /** No data from the bridge for more than STALE_MS: the figures on screen are frozen. */
  stale: boolean
  drive: DriveTimeRow[]
  cautionCall: CautionPitCall | undefined
  rainCall: RainCall | undefined
  trackLimits: ReturnType<typeof trackLimits>
  /** Laps the plan asks of the current tyres beyond what they have left. */
  tyreShortfall: number | null
  lap: LapReading
}

/** Rivals shown on the pit wall. */
const MAX_RIVALS = 6
/** Recent laps a car's pace is read from. */
const PACE_LAPS = 5

function readLap(state: LiveState, history: RaceHistory, data: StrategyData, currentLap: number, nextStopLap: number | null, stopS: number, laneS: number | null): LapReading {
  const pitLossS = pitLossSeconds(stopS, laneS)
  const field = state.field!
  const h = state.fieldHistory
  const me = field.vehicles.find((v) => v.is_player)
  const myLap = me?.laps ?? currentLap
  const guess = new Map<number, NextStopGuess | null>()
  const classLaps = new Map<string, number | null>()
  const stopOf = (v: FieldVehicle) => {
    if (!guess.has(v.id)) {
      if (!classLaps.has(v.class)) classLaps.set(v.class, classStintLaps(h, v.class))
      const g = nextStop(rivalStints(h, v.id, v.vehicle, v.laps ?? 0), classLaps.get(v.class) ?? null)
      // On our lap count: the rival may be laps ahead of or behind us.
      guess.set(v.id, g && { ...g, lap: g.lap - (v.laps ?? myLap) + currentLap })
    }
    return guess.get(v.id)!
  }
  const paceOf = (v: FieldVehicle) =>
    median(h.laps.filter((l) => l.vehicle_id === v.id && l.vehicle === v.vehicle && !l.pit && l.lap_time && l.lap > (v.laps ?? 0) - PACE_LAPS).map((l) => l.lap_time!))
    ?? v.estimated_lap_s
  const base = { vehicles: field.vehicles, trackLength: field.session.track_length_m ?? 0, myLapTime: data.activeLapTime, paceOf }
  const gaps = exitGaps({ ...base, pitLossS: 0, lapsFromNow: 0, rivalStopLoss: () => 0 }) ?? []
  const rivals = gaps.filter((g) => g.sameClass)
    .sort((a, b) => Math.abs(a.gap) - Math.abs(b.gap)).slice(0, MAX_RIVALS)
    .map(({ v, gap }) => {
      const stop = stopOf(v)
      return { v, gapS: gap, lapsSinceStop: v.stint_laps, stop, threat: threatOf({ gapS: gap, rivalStop: stop, myStopLap: nextStopLap, pitLossS }) }
    })
  // A rival whose stop is likely before we come out loses his stop too; a low-confidence guess is not counted.
  const rivalStopLoss = (v: FieldVehicle, within: number) => {
    const g = stopOf(v)
    return g && g.confidence !== 'low' && g.lap > currentLap && g.lap <= currentLap + within ? pitLossS : 0
  }
  return {
    pitLossS, rivals,
    whatIfs: [0, 1, 2].map((k) => pitWhatIf({ ...base, pitLossS, lapsFromNow: k, rivalStopLoss })),
    tyres: tyreTrend(history.tyres),
  }
}

/** What is known without a plan: the runs with who drove them, and what a lap really burns. */
const ranOnly = (d: StrategyData, state: LiveState, drivers: Driver[]): StrategyData => ({
  ...d,
  fuelSaving: undefined,
  activeFuelCons: state.averages.fuel_per_lap ?? 0,
  targetFuelCons: state.averages.fuel_per_lap ?? 0,
  stints: d.stints.filter((s) => s.isDone || s.isCurrent).map((s) => {
    const driver = s.isDone && state.stints[s.id]?.driver
    return driver ? { ...s, driverId: driver, driver: drivers.find((x) => x.user === driver) ?? { ...s.driver, user: driver } } : s
  }),
})

/** Recomputes only when `key` changes, the way useStamped keeps its stamps. */
function useOncePer<T>(key: string, compute: () => T): T {
  const [kept, setKept] = useState<{ key: string; value: T } | null>(null)
  if (kept?.key === key) return kept.value
  const value = compute()
  setKept({ key, value })
  return value
}

export function useWall(): WallData | null {
  const dashboard = useDashboard()
  const { store, members, editStrategy } = dashboard
  const hidden = planHidden(dashboard)
  const state = useSampled(store)
  const { plan, edit, undo } = useStrategy(store, editStrategy)
  const history = useRaceHistory(store)
  const now = useNow(500)
  const team = { members }
  const input = strategyInputs(state, plan, team)
  const all = input && calculateStrategy(input)
  const data = all && hidden ? ranOnly(all, state, input.drivers) : all
  const next = data?.stints.find((s) => s.isNext)
  const myLap = state.field?.vehicles.find((v) => v.is_player)?.laps
  const lap = useOncePer(`${myLap}|${history.lastLap}|${state.fieldHistory.stops.length}|${next?.startLap}`, () =>
    input && data && state.field ? readLap(state, history, data, input.currentLap, next?.startLap ?? null, next?.stopS || input.strategyEstPitTime, input.pitLaneLoss ?? null) : null)
  if (!input || !data || !lap) return null
  const caution = cautionInputs(state, plan, team)
  const rain = rainInputs(state)
  const session = state.field?.session
  const wear = tyreWear(wearFromLaps(state.laps))
  return {
    state, planned: !hidden, plan, edit, undo, data, input, history, now,
    current: data.stints.find((s) => s.isCurrent),
    next, lap,
    span: (s) => (hidden && s.isCurrent ? { from: stintBounds(s, state.stints).from, to: input.currentLap } : stintBounds(s, state.stints)),
    changeAt: (s) => clockAtLap({
      lap: stintBounds(s, state.stints).from, currentLap: input.currentLap, laps: state.laps, lapTime: data.activeLapTime, now,
      intoLapS: intoLapSeconds(state.car?.lap_distance_m, session?.track_length_m, data.activeLapTime),
    }),
    driverColor: (user) => input.drivers.find((d) => d.user === user)?.color ?? '#7a8296',
    stale: isStale(state.lastDataAt, now),
    drive: calculateDriveTime(driveInputs(state, plan, team)).rows,
    cautionCall: caution && !hidden ? calculateCautionPit(caution) : undefined,
    rainCall: rain ? calculateRainCall(rain) : undefined,
    trackLimits: trackLimits(state.car?.track_limits_steps, session?.track_limits_steps_per_point, session?.track_limits_steps_per_penalty),
    tyreShortfall: hidden ? null : tyreShortfall(wear?.lapsLeft ?? null, data.stints, input.currentLap),
  }
}
