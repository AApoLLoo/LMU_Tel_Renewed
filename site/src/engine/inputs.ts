// From the live state and the shared plan to each engine's input. Every function returns null
// until the data it needs has arrived, so screens show a waiting mark instead of a wrong figure.
// Averages come from the server, never recomputed here.
import type { Car, Env, Field, ForecastNode, SessionKind } from '../protocol'
import type { LiveState } from '../live/store'
import type { RacePlan, RaceSettings } from '../strategy/plan'
import type { CautionPitParams } from './cautionPit'
import { drivenSeconds, type DriveTimeInput } from './driveTime'
import type { RainParams } from './rainCall'
import { pitLaneLoss } from './pitLane'
import { calculateStrategy, isHybridCategory, pitLossSeconds, type StrategyInput, type StrategySessionMode } from './strategyEngine'
import type { Driver } from './types'

export interface TeamInfo {
  /** Account names, in lineup order. */
  members: string[]
}

/** Driver colours when the plan has none; the first four stay apart for a colour-blind reader. */
const PALETTE = ['#4f86ff', '#c98500', '#00a3b4', '#d0427e', '#8f7bf0', '#7f9b3c']

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** A game value counts only when positive: 0 means the game has not filled it in yet. */
const fromGameValue = (v: number | null | undefined): number | null => (finite(v) && v > 0 ? v : null)

/** LMU's pit stop estimate, in seconds (`pit_estimate.total`). */
export function pitTimeSeconds(env: Env | null): number | null {
  const est = env?.pit_estimate
  if (typeof est !== 'object' || est === null) return null
  const total = (est as Record<string, unknown>).total
  return finite(total) && total >= 0 ? total : null
}

/** 0–1 → %. */
export const vePercent = (f: number | null): number | null => (f === null ? null : f * 100)

/**
 * Litres to add at the stop before stint `stint`, from its plan setting (a target level, or FULL),
 * once `burnt` litres have gone between now and the stop.
 */
export function fuelToAdd(plan: RacePlan, car: Car | null, stint: number, burnt = 0): number | null {
  const target = plan.stints[stint]?.fuel
  if (target === undefined || car?.fuel_l == null) return null
  const arrival = Math.max(0, car.fuel_l - burnt)
  const room = Math.max(0, (fromGameValue(car.fuel_capacity_l) ?? plan.race.tank_l) - arrival)
  const wanted = target === 'FULL' ? room : target - arrival
  return Math.min(room, Math.max(0, wanted))
}

const modeOf = (kind: SessionKind): StrategySessionMode =>
  kind === 'race' ? 'RACE' : kind === 'qualify' ? 'QUALIFY' : 'PRACTICE'

const me = (field: Field) => field.vehicles.find((v) => v.is_player)

/** The colour of each driver of the lineup; grey for one who left it. */
export const driverColors = (plan: RacePlan, members: string[]) => (user: string): string => {
  const i = members.indexOf(user)
  return plan.drivers[user]?.color ?? (i < 0 ? '#7a8296' : PALETTE[i % PALETTE.length]!)
}

function driversOf(s: LiveState, plan: RacePlan, team: TeamInfo): Driver[] {
  const driven = drivenSeconds(s.laps)
  // A visitor is not told the lineup: those who drove, then who is in the car.
  const users = team.members.length ? team.members : [...new Set([...s.laps.map((l) => l.driver), ...(s.activeDriver ? [s.activeDriver] : [])])]
  const colorOf = driverColors(plan, users)
  return users.map((user) => ({
    user,
    color: colorOf(user),
    drivenS: driven[user] ?? 0,
  }))
}

/** Index of the stint being driven: the server's last one, or a new one right after a pit lap. */
export function currentStint(s: LiveState): number {
  const last = s.laps[s.laps.length - 1]
  if (!s.stints.length) return 0
  return last?.pit_lap ? s.stints.length : s.stints.length - 1
}


export interface EffectiveRaceSettings {
  values: RaceSettings
  fromGame: Set<keyof RaceSettings>
}

/** The plan's manual race settings, each replaced by the game's value when the game sends one. */
export function raceSettings(s: LiveState, plan: RacePlan): EffectiveRaceSettings {
  // end_s is the current session's length: a race length only in a race session.
  const end = s.field?.session.kind === 'race' ? fromGameValue(s.field.session.end_s) : null
  const game: Partial<RaceSettings> = {
    duration_h: end === null ? undefined : end / 3600,
    tank_l: fromGameValue(s.car?.fuel_capacity_l) ?? undefined,
    fuel_per_lap: fromGameValue(s.env?.expected_fuel_per_lap) ?? undefined,
    ve_per_lap: fromGameValue(s.env?.expected_ve_per_lap) ?? undefined,
    pit_time_s: fromGameValue(pitTimeSeconds(s.env)) ?? undefined,
  }
  const values = { ...plan.race }
  const fromGame = new Set<keyof RaceSettings>()
  for (const [k, v] of Object.entries(game) as [keyof RaceSettings, number | undefined][]) {
    if (v === undefined) continue
    values[k] = v
    fromGame.add(k)
  }
  return { values, fromGame }
}

/** Class of the player's car in the game, '' when it is not in the field (spectating, no game). */
export const playerClass = (s: LiveState): string => (s.field && me(s.field)?.class) || ''

/** The class decides when the game gives it; without it, an energy per lap above 0 means the car uses virtual energy. */
export function usesVE(s: LiveState, plan: RacePlan): boolean {
  const cls = playerClass(s)
  const measured = (s.averages.ve_per_lap ?? 0) > 0
  return cls ? isHybridCategory(cls) || measured : measured || raceSettings(s, plan).values.ve_per_lap > 0
}

export function strategyInputs(s: LiveState, plan: RacePlan, team: TeamInfo, nowMs = Date.now()): StrategyInput | null {
  const { car, field } = s
  if (!car || !field) return null
  const race = raceSettings(s, plan).values
  const mine = me(field)
  const leader = field.vehicles.find((v) => v.position === 1)
  const lapNow = mine?.laps ?? car.lap ?? 0
  const lastVe = s.laps[s.laps.length - 1]?.ve_used ?? null
  return {
    currentLap: lapNow,
    carCategory: playerClass(s),
    fuelCurrent: car.fuel_l ?? 0,
    fuelMax: race.tank_l,
    fuelAvgCons: s.averages.fuel_per_lap ?? 0,
    veAvgCons: vePercent(s.averages.ve_per_lap) ?? 0,
    veLastLapCons: vePercent(lastVe) ?? 0,
    strategyEstPitTime: race.pit_time_s,
    currentStint: currentStint(s),
    currentStintRun: Math.max(0, lapNow - ((s.stints[currentStint(s)]?.first_lap ?? lapNow + 1) - 1)),
    manualFuelTarget: plan.target?.fuel_per_lap,
    manualVETarget: plan.target?.ve_per_lap || undefined,
    raceTimeRemaining: field.session.remaining_s ?? 0,
    avgLapTimeSeconds: s.averages.lap_time ?? 0,
    leaderAvgLapTime: leader?.estimated_lap_s ?? 0,
    activeDriver: s.activeDriver ?? '',
    sessionMode: modeOf(field.session.kind),
    drivers: driversOf(s, plan, team),
    stintConfig: plan.stints,
    stintNotes: plan.notes,
    fuelCons: race.fuel_per_lap,
    veCons: race.ve_per_lap,
    tankCapacity: race.tank_l,
    isHypercar: /hyper/i.test(playerClass(s)),
    isLMGT3: /gt3/i.test(playerClass(s)),
    allVehicles: field.vehicles,
    trackLength: field.session.track_length_m ?? 0,
    veCurrent: vePercent(car.ve_fraction) ?? 0,
    pitStopTimes: s.env?.pit_stop_times ?? null,
    pitLaneLoss: pitLaneLoss(s.laps, s.averages.lap_time) ?? race.lane_s,
    away: plan.away, nowMs,
  }
}

export function cautionInputs(s: LiveState, plan: RacePlan, team: TeamInfo): CautionPitParams | null {
  const { car, field } = s
  if (!car || !field) return null
  const race = raceSettings(s, plan).values
  const lapTime = s.averages.lap_time ?? 0
  const remaining = field.session.remaining_s ?? 0
  // The same stop time as the strategy: the next stop as the crew times it, else the estimate.
  const strat = strategyInputs(s, plan, team)
  const nextStop = strat ? calculateStrategy(strat).stints.find((x) => x.isNext)?.stopS : undefined
  return {
    yellowFlagState: field.session.yellow_flag_state,
    onLeadLap: (me(field)?.laps_behind_leader ?? 0) === 0,
    pitLoss: pitLossSeconds(nextStop || race.pit_time_s, pitLaneLoss(s.laps, s.averages.lap_time) ?? race.lane_s),
    lapsLeft: lapTime > 0 ? Math.ceil(remaining / lapTime) : 0,
    fuelCurrent: car.fuel_l ?? 0,
    tankCapacity: race.tank_l,
    fuelCons: s.averages.fuel_per_lap ?? race.fuel_per_lap,
    useVE: usesVE(s, plan),
    veCurrent: vePercent(car.ve_fraction) ?? 0,
    veCons: vePercent(s.averages.ve_per_lap) ?? race.ve_per_lap,
  }
}

function forecastFor(env: Env | null, kind: SessionKind): ForecastNode[] {
  const f = env?.forecast
  if (!f) return []
  return kind === 'race' ? f.race : kind === 'qualify' ? f.qualify : f.practice
}

export function rainInputs(s: LiveState): RainParams | null {
  const { car, field } = s
  if (!car || !field) return null
  const session = field.session
  return {
    compound: car.tyres.compound[0] ?? '',
    trackWetness: (session.wetness_avg ?? 0) * 100,
    rainIntensity: session.raining ?? 0,
    forecast: forecastFor(s.env, session.kind),
    elapsed: session.elapsed_s ?? 0,
    sessionDuration: session.end_s ?? 0,
    lapTime: s.averages.lap_time ?? 0,
  }
}

/** Needs only the laps: drive time shows even when no car is on track. */
export function driveInputs(s: LiveState, plan: RacePlan, team: TeamInfo): DriveTimeInput {
  return {
    drivers: driversOf(s, plan, team),
    activeDriver: s.activeDriver,
    raceTimeRemaining: s.field?.session.remaining_s ?? 0,
    minSeconds: plan.race.drive_min_s,
    maxSeconds: plan.race.drive_max_s,
  }
}

/**
 * Litres to add at the next stop, against what is left on arrival (laps to the stop × consumption
 * burnt from today's level): the stint's plan setting if it has one, else the level its planned laps
 * need; never more than the room left in the tank.
 */
export function nextStopFuel(
  plan: RacePlan,
  car: Car | null,
  next: { id: number; startLap: number; lapsCount: number },
  fuelPerLap: number,
  currentLap: number,
): number | null {
  const burnt = Math.max(0, next.startLap - currentLap) * fuelPerLap
  const configured = fuelToAdd(plan, car, next.id, burnt)
  if (configured !== null || car?.fuel_l == null) return configured
  const arrival = Math.max(0, car.fuel_l - burnt)
  const room = Math.max(0, (fromGameValue(car.fuel_capacity_l) ?? plan.race.tank_l) - arrival)
  return Math.min(room, Math.max(0, next.lapsCount * fuelPerLap - arrival))
}
