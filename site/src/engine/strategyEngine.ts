// Stint plan, pit rejoin prediction and fuel saving, ported from the old site's engine.
// Drivers are account names; the per-stint settings come from the shared RacePlan.
import type { FieldVehicle, PitStopTimes } from '../protocol'
import type { StintConfig } from '../strategy/plan'
import { isAway, type Away } from './availability'
import { DEFAULT_LAP_TIME, DEFAULT_STATIONARY_TIME, MAX_STINTS, PIT_LANE_LOSS } from './constants'
import { stopSeconds, tyreChange } from './pitStop'
import type { Driver } from './types'
import { exitGaps } from './pitWhatIf'

export type StrategySessionMode = 'RACE' | 'QUALIFY' | 'PRACTICE' | 'UNKNOWN'

export interface StrategyInput {
  // Telemetry
  currentLap: number
  carCategory: string
  fuelCurrent: number
  fuelMax: number
  fuelAvgCons: number
  /** %/lap */
  veAvgCons: number
  veLastLapCons: number
  strategyEstPitTime: number

  // Race state
  currentStint: number
  /** Laps already run in it. */
  currentStintRun?: number
  raceTimeRemaining: number
  avgLapTimeSeconds: number
  leaderAvgLapTime: number
  activeDriver: string
  sessionMode: StrategySessionMode

  // Configuration
  drivers: Driver[]
  stintConfig: Record<string, StintConfig>
  /** Keyed by stint index. */
  stintNotes: Record<string, string>
  fuelCons: number
  veCons: number
  tankCapacity: number
  manualFuelTarget?: number | null
  manualVETarget?: number | null

  // Team flags
  isHypercar: boolean
  isLMGT3: boolean

  // Vehicles for pit prediction
  allVehicles: FieldVehicle[]
  trackLength?: number // m, enables the exact pit-exit prediction
  veCurrent?: number // % of virtual energy left in the car
  /** Crew timings from the game; without them the stop lasts `strategyEstPitTime`. */
  pitStopTimes?: PitStopTimes | null
  /** Pit lane time measured on the team's stops; the default without one. */
  pitLaneLoss?: number | null
  /** When each driver cannot drive, and what time it is; nobody is away without both. */
  away?: Record<string, Away[]>
  nowMs?: number
}

export interface Stint {
  id: number
  stopNum: number
  startLap: number
  endLap: number
  /** Display text, or 'DONE' for a past stint. */
  fuel: string
  virtualEnergy?: string
  tyres?: string
  driver: Driver
  /** Account name. */
  driverId: string
  driverSource?: 'config' | 'auto'
  isCurrent: boolean
  isNext: boolean
  isDone: boolean
  note: string
  /** Laps still to run, for the stint being driven. */
  lapsCount: number
  /** Laps already run in the stint being driven, 0 for the others: a planned length is `ranLaps + lapsCount`. */
  ranLaps: number
  /** Stationary time of the stop before this stint, from the game's crew timings (future stints only). */
  stopS?: number
  /** Its driver said they could not drive then. */
  away?: boolean
  /** On rain tyres. */
  wet?: boolean
}

export interface FuelSaving {
  stopsRemaining: number
  lapsLeft: number
  fuelCons: number
  fuelTarget: number | null
  veCons: number
  veTarget: number | null
  savePct: number // % of current consumption to save, worst of fuel and energy
  timeGain: number // s, one pit stop avoided
}

export interface PitPrediction {
  predictedPosition: number
  predictedClassPosition: number
  carAhead: string | null
  carBehind: string | null
  gapToAhead: number
  gapToBehind: number
  trafficLevel: 'CLEAR' | 'BUSY' | 'TRAFFIC'
}

export interface StrategyData {
  stints: Stint[]
  totalLaps: number
  /** False when the plan stops at MAX_STINTS before the flag (counts after it are partial). */
  complete: boolean
  lapsPerTank: number
  activeFuelCons: number
  activeVECons: number
  activeLapTime: number
  pitStopsRemaining: number
  targetFuelCons: number
  targetVECons: number
  fuelSaving?: FuelSaving
  pitPrediction?: PitPrediction
}

/** Cars whose class runs on virtual energy. */
export const isHybridCategory = (category: string): boolean => /hyper|lmh|lmdh|gt3/i.test(category)

const safeDriver = (drivers: Driver[], user: string | undefined): Driver =>
  drivers.find((d) => d.user === user) ?? { user: user ?? '', color: '#64748b', drivenS: 0 }

/** Rounding of the seconds must not add a lap. */
const EPS = 1e-6

/** Part of the lap already run, 0 when unknown. */
const intoLap = (v: FieldVehicle | undefined, trackLength: number) =>
  (v?.lap_distance_m != null && trackLength > 0 ? Math.min(1, Math.max(0, v.lap_distance_m / trackLength)) : 0)

/** The flag falls when the leader crosses the line once the time is up. */
const secondsToFlag = (remaining: number, leaderLapTime: number, leaderInto: number) =>
  (leaderLapTime > 0 ? (Math.ceil(leaderInto + remaining / leaderLapTime - EPS) - leaderInto) * leaderLapTime : remaining)

export function calculateStrategy(input: StrategyInput): StrategyData {
  const {
    currentLap, carCategory, fuelCurrent, fuelMax, fuelAvgCons, veAvgCons, veLastLapCons,
    strategyEstPitTime,
    currentStint: currentStintIndex, currentStintRun = 0, raceTimeRemaining, avgLapTimeSeconds,
    leaderAvgLapTime, activeDriver, sessionMode,
    drivers, stintConfig, stintNotes,
    fuelCons, veCons, tankCapacity: configTankCapacity,
    manualFuelTarget, manualVETarget,
    isHypercar,
    allVehicles,
    trackLength = 0,
    veCurrent = 0,
    pitStopTimes,
    pitLaneLoss = null,
    away = {}, nowMs,
  } = input

  // 1. Race targets
  const mine = allVehicles.find((v) => v.is_player)
  const myAvg = [avgLapTimeSeconds, mine?.estimated_lap_s ?? 0].find((s) => s > 0) ?? DEFAULT_LAP_TIME

  const activeFuelCons = Math.max(0.1, fuelAvgCons || fuelCons)
  const tankCapacity = Math.max(1, fuelMax || configTankCapacity)
  const maxLapsFuel = Math.floor(tankCapacity / activeFuelCons)
  const isRaceSession = sessionMode === 'RACE'

  // Race: seconds from my last crossing of the line to the flag, less the stops once planned; my car then
  // finishes its lap. Elsewhere: two tanks at most.
  const intoMyLap = intoLap(mine, trackLength) * myAvg
  let secondsLeft = secondsToFlag(raceTimeRemaining, leaderAvgLapTime, intoLap(allVehicles.find((v) => v.position === 1), trackLength)) + intoMyLap
  /** At my last crossing of the line. */
  const secondsAtLine = secondsLeft
  const timedLaps = raceTimeRemaining > 0 ? Math.ceil(raceTimeRemaining / myAvg) : maxLapsFuel
  const lapsTarget = currentLap + Math.max(1, Math.min(timedLaps, maxLapsFuel * 2))
  const lapsLeftAt = (lap: number, stopLoss: number) =>
    (isRaceSession ? Math.ceil((secondsLeft - stopLoss) / myAvg - EPS) : lapsTarget - lap)

  // 2. Hybrid / virtual energy
  const useVE = isHybridCategory(carCategory) || isHypercar || veLastLapCons > 0.1 || veAvgCons > 0.1

  // 3. Consumption
  const activeVECons = useVE ? Math.max(0.1, veAvgCons || veCons) : 0

  const stints: Stint[] = []

  const configuredDriver = (idx: number): string | undefined => stintConfig[idx]?.driver || undefined

  /** The next one in turn who can drive then; the next one all the same when nobody can. */
  const nextDriver = (prev: string | undefined, gone: (user: string) => boolean = () => false): string | undefined => {
    const first = drivers.findIndex((d) => d.user === prev) + 1
    const turn = drivers.map((_, k) => drivers[(first + k) % drivers.length]!.user)
    return turn.find((u) => !gone(u)) ?? turn[0]
  }

  // A. Past stints
  for (let i = 0; i < currentStintIndex; i++) {
    const config = stintConfig[i] ?? {}
    const configured = configuredDriver(i)
    const user = configured ?? nextDriver(i > 0 ? stints[i - 1]?.driverId : activeDriver)
    const d = safeDriver(drivers, user)
    stints.push({
      id: i, stopNum: i + 1, startLap: 0, endLap: 0, lapsCount: 0, ranLaps: 0,
      fuel: 'DONE', driver: d, driverId: d.user, tyres: config.tyres,
      driverSource: configured ? 'config' : 'auto',
      isCurrent: false, isNext: false, isDone: true,
      note: stintNotes[i] ?? '',
    })
  }

  // B. Current and future stints
  let simulationLap = currentLap
  let simIdx = currentStintIndex

  let complete = false

  for (;;) {
    const lapsLeft = lapsLeftAt(simulationLap, simIdx > currentStintIndex ? pitLossSeconds(strategyEstPitTime, pitLaneLoss) : 0)
    if (lapsLeft <= 0) {
      complete = true
      break
    }
    if (simIdx > currentStintIndex + (isRaceSession ? MAX_STINTS : 2)) break
    const config = stintConfig[simIdx] ?? {}

    // What is in the car burns at today's rate; the stints to come are planned on what the team aims for.
    const aim = (cons: number, target: number | null | undefined) => (simIdx > currentStintIndex && target ? Math.min(cons, target) : cons)
    const stintFuelCons = aim(activeFuelCons, manualFuelTarget)
    const stintVECons = useVE && activeVECons > 0 ? aim(activeVECons, manualVETarget) : 0
    const stintMaxLapsByVE = stintVECons > 0 ? Math.floor(100 / stintVECons) : 999
    const stintMaxLapsByFuel = Math.floor(tankCapacity / stintFuelCons)
    let stintMaxLaps = useVE ? Math.min(stintMaxLapsByVE, stintMaxLapsByFuel) : stintMaxLapsByFuel
    if (simIdx === currentStintIndex) {
      // The stint being driven ends when what is left in the car runs out; an unknown level (0) keeps a full tank.
      if (fuelCurrent > 0) stintMaxLaps = Math.min(stintMaxLaps, Math.floor(fuelCurrent / stintFuelCons))
      if (stintVECons > 0 && veCurrent > 0) stintMaxLaps = Math.min(stintMaxLaps, Math.floor(veCurrent / stintVECons))
    }

    let lapsDuration = stintMaxLaps
    const ranLaps = simIdx === currentStintIndex ? currentStintRun : 0
    if (config.laps && config.laps > 0) lapsDuration = Math.min(Math.max(1, config.laps - ranLaps), stintMaxLaps)
    lapsDuration = Math.max(1, Math.min(lapsDuration, lapsLeft))

    const startMs = (nowMs ?? 0) + (secondsAtLine - secondsLeft - intoMyLap) * 1000
    const gone = (u: string) => nowMs !== undefined && isAway(away[u], Math.max(startMs, nowMs), startMs + lapsDuration * myAvg * 1000)
    const configured = configuredDriver(simIdx)
    let user = configured
    if (!user && simIdx === currentStintIndex) {
      user = activeDriver // the current stint is driven by whoever is in the car now
    } else if (!user && drivers.length > 0) {
      const prevStint = stints[stints.length - 1]
      user = nextDriver(prevStint ? prevStint.driverId : activeDriver, gone)
    }
    const d = safeDriver(drivers, user)

    const fuelNeeded = lapsDuration * stintFuelCons
    let veDisplay = '-'
    if (useVE && stintVECons > 0) veDisplay = `${(lapsDuration * stintVECons).toFixed(0)} %`

    // A car on virtual energy refuels by energy: the game adds fuel at the car's ratio of litres per % of energy,
    // which is what it burns of each per lap.
    const fuelPerVE = stintVECons > 0 ? stintFuelCons / stintVECons : 0
    const fuelFromVE = useVE && stintVECons > 0 ? Math.min(100, lapsDuration * stintVECons) * fuelPerVE : fuelNeeded
    const fuelDisplay = simIdx === currentStintIndex
      ? `${fuelCurrent.toFixed(1)} L (reste)`
      : `${fuelFromVE.toFixed(1)} L`

    // What the crew adds before this stint: what the stint uses (energy decides the fuel when the car runs on it),
    // less what the car still has when it arrives — known for the next stop only (0 = level unknown).
    let stopS: number | undefined
    if (pitStopTimes && simIdx > currentStintIndex) {
      const next = simIdx === currentStintIndex + 1
      const lapsToStop = simulationLap - currentLap
      const left = (level: number, cons: number) => (next && level > 0 ? Math.max(0, level - lapsToStop * cons) : 0)
      const veNeed = useVE && stintVECons > 0 ? Math.min(100, lapsDuration * stintVECons) : 0
      const fuelNeed = veNeed > 0 ? veNeed * fuelPerVE : Math.min(tankCapacity, fuelNeeded)
      stopS = stopSeconds(pitStopTimes, {
        fuelL: Math.max(0, fuelNeed - left(fuelCurrent, stintFuelCons)),
        vePct: Math.max(0, veNeed - left(veCurrent, stintVECons)),
        tyres: tyreChange(config.tyres),
        driverChange: stints[stints.length - 1]?.driverId !== d.user,
      })
    }

    stints.push({
      stopS,
      id: simIdx, stopNum: simIdx + 1,
      startLap: simulationLap, endLap: simulationLap + lapsDuration,
      lapsCount: lapsDuration, ranLaps, fuel: fuelDisplay,
      virtualEnergy: veDisplay,
      driver: d, driverId: d.user, tyres: config.tyres || 'AUTO',
      driverSource: configured ? 'config' : 'auto',
      isCurrent: simIdx === currentStintIndex,
      isNext: simIdx === currentStintIndex + 1,
      isDone: false, note: stintNotes[simIdx] ?? '',
      away: isRaceSession && gone(d.user), wet: config.wet,
    })

    secondsLeft -= lapsDuration * myAvg + (simIdx > currentStintIndex ? pitLossSeconds(stopS || strategyEstPitTime, pitLaneLoss) : 0)
    simulationLap += lapsDuration
    simIdx++
  }
  const totalLaps = isRaceSession ? simulationLap : lapsTarget

  // A stop the game times at 0 (no crew times) says nothing: keep the estimate.
  const stopTime = stints.find((s) => s.isNext)?.stopS || strategyEstPitTime
  const pitLoss = pitLossSeconds(stopTime, pitLaneLoss)
  const pitPrediction = calculatePitPrediction(allVehicles, pitLoss, trackLength, avgLapTimeSeconds)

  const fuelSaving = isRaceSession
    ? calculateFuelSaving({
        lapsLeft: totalLaps - currentLap,
        fuelCurrent, tankCapacity, fuelCons: activeFuelCons,
        useVE, veCurrent, veCons: activeVECons,
        pitLoss,
      })
    : undefined

  return {
    stints,
    totalLaps,
    complete,
    lapsPerTank: maxLapsFuel,
    activeFuelCons,
    activeVECons,
    activeLapTime: avgLapTimeSeconds,
    pitStopsRemaining: Math.max(0, stints.length - 1 - currentStintIndex),
    targetFuelCons: manualFuelTarget ?? activeFuelCons,
    targetVECons: useVE ? (manualVETarget ?? activeVECons) : 0,
    pitPrediction,
    fuelSaving,
  }
}

/** Time lost by one stop: pit lane (measured, else a default) plus the time stopped (default when unknown). */
export const pitLossSeconds = (strategyEstPitTime: number, laneLoss: number | null = null) =>
  (laneLoss ?? PIT_LANE_LOSS) + (strategyEstPitTime > 0 ? strategyEstPitTime : DEFAULT_STATIONARY_TIME)

/** Stops still needed for one resource (fuel in L, or virtual energy in %), refilling to full each time. */
export const stopsFor = (lapsLeft: number, current: number, capacity: number, consPerLap: number) =>
  Math.max(0, Math.ceil((lapsLeft * consPerLap - current) / capacity))

/**
 * Consumption per lap that finishes the race with one stop fewer. Fuel and virtual energy are
 * checked apart (each refills to full at a stop); the one needing more stops decides.
 */
export function calculateFuelSaving(p: {
  lapsLeft: number
  fuelCurrent: number; tankCapacity: number; fuelCons: number
  useVE: boolean; veCurrent: number; veCons: number
  pitLoss: number
}): FuelSaving | undefined {
  if (p.lapsLeft <= 0 || p.fuelCurrent <= 0 || p.fuelCons <= 0) return undefined
  const useVE = p.useVE && p.veCons > 0 && p.veCurrent > 0

  const fuelStops = stopsFor(p.lapsLeft, p.fuelCurrent, p.tankCapacity, p.fuelCons)
  const veStops = useVE ? stopsFor(p.lapsLeft, p.veCurrent, 100, p.veCons) : 0
  const stops = Math.max(fuelStops, veStops)
  if (stops === 0) return undefined // already goes to the flag

  // Only a resource that needs all `stops` has to be saved; the other already fits in one stop fewer.
  const targetFor = (current: number, capacity: number) => (current + (stops - 1) * capacity) / p.lapsLeft
  const fuelTarget = fuelStops === stops ? targetFor(p.fuelCurrent, p.tankCapacity) : null
  const veTarget = useVE && veStops === stops ? targetFor(p.veCurrent, 100) : null
  const savePct = Math.max(
    fuelTarget !== null ? (1 - fuelTarget / p.fuelCons) * 100 : 0,
    veTarget !== null ? (1 - veTarget / p.veCons) * 100 : 0,
  )

  return { stopsRemaining: stops, lapsLeft: p.lapsLeft, fuelCons: p.fuelCons, fuelTarget, veCons: p.veCons, veTarget, savePct, timeGain: p.pitLoss }
}

function calculatePitPrediction(
  allVehicles: FieldVehicle[],
  totalPitLoss: number,
  trackLength: number,
  myLapTime: number,
): PitPrediction | undefined {

  const rivals = exitGaps({ vehicles: allVehicles, trackLength, myLapTime, pitLossS: totalPitLoss, lapsFromNow: 0, paceOf: () => null, rivalStopLoss: () => 0 })
  if (!rivals) return undefined
  const ahead = rivals.filter((r) => r.gap > 0)
  const behind = rivals.filter((r) => r.gap <= 0)
  // Nearest class rivals: the cars that matter for the result.
  const nearest = (list: typeof rivals) => list
    .filter((r) => r.sameClass)
    .reduce<(typeof rivals)[number] | null>((best, r) => (!best || Math.abs(r.gap) < Math.abs(best.gap) ? r : best), null)
  const carName = (v: FieldVehicle) => v.driver || `Voiture #${v.id}`
  const classAhead = nearest(ahead)
  const classBehind = nearest(behind)

  // Traffic counts every class: a slower car still blocks the out-lap.
  const trafficCount = rivals.filter((r) => Math.abs(r.gap) < 5).length
  const trafficLevel = trafficCount >= 3 ? 'TRAFFIC' : trafficCount >= 1 ? 'BUSY' : 'CLEAR'

  return {
    predictedPosition: ahead.length + 1,
    predictedClassPosition: ahead.filter((r) => r.sameClass).length + 1,
    carAhead: classAhead ? carName(classAhead.v) : null,
    carBehind: classBehind ? carName(classBehind.v) : null,
    gapToAhead: classAhead ? classAhead.gap : 0,
    gapToBehind: classBehind ? -classBehind.gap : 0,
    trafficLevel,
  }
}
