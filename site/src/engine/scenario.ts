// "What if we ran the race this way?": a stint plan played lap by lap to the flag, to compare plans with each other.
// A lap costs the base pace, plus wear × tyre age, plus what saving fuel costs; a stop costs the lane plus the crew's work.
// It ranks plans; it does not predict the result: traffic, rain and cautions are left out.
import type { PitStopTimes } from '../protocol'
import { isAway, type Away } from './availability'
import type { LiveState } from '../live/store'
import type { Measured, RacePlan, StintConfig } from '../strategy/plan'
import { driveInputs, raceSettings, strategyInputs, usesVE, vePercent, type TeamInfo } from './inputs'
import { pitLaneLoss } from './pitLane'
import { stopSeconds, tyreChange } from './pitStop'
import { median } from './rivals'
import { intoLapSeconds } from './stintTimes'
import { splitTyreStints } from './tyreDeg'
import type { Driver } from './types'

/** Where the race stands and what a lap costs; times count from now (or from the start, before the race). */
export interface ScenarioBase {
  live: boolean
  /** Laps completed. */
  lap: number
  /** Index of the stint being driven. */
  stint: number
  /** Its laps already run. */
  ranLaps: number
  intoLapS: number
  remainingS: number
  driver: string
  /** On new tyres. */
  lapTimeS: number
  /** Seconds lost per lap of tyre age. */
  tyreDegS: number
  tyreAge: number
  /** Seconds lost per lap for each percent saved. */
  saveCostS: number
  tankL: number
  fuelPerLap: number
  /** Null: full tank. */
  fuelNowL: number | null
  /** %, 0 without virtual energy. */
  vePerLap: number
  veNowPct: number | null
  laneS: number
  stopTimes: PitStopTimes | null
  /** Time stopped when the game gives no crew times. */
  stopEstS: number
  drivers: Driver[]
  driveMinS: number
  driveMaxS: number
  /** Changed so far. */
  tyresUsed: number
  tyresAvailable: number | null
  /** The real time at 0; null before the race when nobody said when it starts. */
  nowMs: number | null
  /** When each driver cannot drive. */
  away: Record<string, Away[]>
}

export interface ScenarioPlan {
  /** Keyed by stint index, as in the shared plan. */
  stints: Record<string, StintConfig>
  /** Fuel and energy saved on every lap, in %. */
  savePct: number
}

export interface SimStint {
  id: number
  driver: string
  color: string
  /** Lap boundaries, (from, to]. */
  from: number
  to: number
  startS: number
  endS: number
  /** Longest it can be on what the car carries. */
  maxLaps: number
  tyres: 0 | 2 | 4
  /** Laps on the tyres when it starts. */
  tyreAge: number
  /** Time stopped before it; 0 for the first. */
  stopS: number
  /** Its driver said they could not drive then. */
  away: boolean
  /** On rain tyres. */
  wet: boolean
}

export interface ScenarioAlert { kind: 'over_max' | 'under_min' | 'tyres' | 'away'; user?: string; /** Its index. */ stint?: number }

export interface SimResult {
  stints: SimStint[]
  /** Laps covered when the time runs out, with the part of the last one. */
  laps: number
  /** When each lap from here ends. */
  lapEnds: number[]
  stops: number
  /** Tyres changed by the flag, those already used included. */
  tyres: number
  /** Seconds at the wheel at the flag, per driver. */
  wheel: Record<string, number>
  alerts: ScenarioAlert[]
}

const MAX_STINTS = 120
const EPS = 1e-6

export function simulate(b: ScenarioBase, plan: ScenarioPlan): SimResult {
  const stints: SimStint[] = []
  const wheel: Record<string, number> = Object.fromEntries(b.drivers.map((d) => [d.user, d.drivenS]))
  const keep = 1 - plan.savePct / 100
  const fuelCons = Math.max(EPS, b.fuelPerLap * keep)
  const veCons = b.vePerLap * keep
  const lasts = (fuel: number, ve: number) => Math.floor(Math.min(fuel / fuelCons, veCons > 0 ? ve / veCons : Infinity) + EPS)
  const color = (user: string) => b.drivers.find((d) => d.user === user)?.color ?? '#64748b'

  const lapEnds: number[] = []
  let t = 0 - b.intoLapS
  let lap = b.lap
  let laps = b.lap
  let age = b.tyreAge
  let tyres = b.tyresUsed
  let fuel = b.fuelNowL ?? b.tankL
  let ve = b.veNowPct ?? 100
  if (b.lapTimeS <= 0) return { stints, laps, lapEnds, stops: 0, tyres, wheel, alerts: [] }

  for (let id = b.stint; t < b.remainingS && stints.length < MAX_STINTS; id++) {
    const cfg = plan.stints[id] ?? {}
    const first = stints.length === 0
    const ran = first ? b.ranLaps : 0
    const prev = stints[stints.length - 1]
    const max = first ? ran + Math.max(1, lasts(fuel, ve)) : Math.max(1, lasts(b.tankL, 100))
    const planned = Math.min(max, Math.max(ran + 1, cfg.laps && cfg.laps > 0 ? Math.round(cfg.laps) : max))
    const gone = (user: string) => b.nowMs !== null && isAway(b.away[user], b.nowMs + t * 1000, b.nowMs + Math.min(b.remainingS, t + (planned - ran) * b.lapTimeS) * 1000)
    const next = () => {
      const after = b.drivers.findIndex((d) => d.user === prev?.driver) + 1
      const turn = b.drivers.map((_, k) => b.drivers[(after + k) % b.drivers.length]!.user)
      return turn.find((u) => !gone(u)) ?? turn[0] ?? ''
    }
    const driver = first && b.live && b.driver ? b.driver : cfg.driver || next()

    const away = gone(driver)
    const change = first ? 0 : tyreChange(cfg.tyres)
    let stopS = 0
    if (!first) {
      if (change === 4) age = 0
      else if (change === 2) age /= 2 // two new, two old: half the wear
      tyres += change
      // The last stop only fills for the laps left.
      const need = Math.min(planned, Math.max(1, Math.ceil((b.remainingS - t - b.laneS) / b.lapTimeS)))
      const work = { fuelL: Math.max(0, need * fuelCons - fuel), vePct: Math.max(0, need * veCons - ve) }
      stopS = (b.stopTimes && stopSeconds(b.stopTimes, { ...work, tyres: change, driverChange: driver !== prev!.driver })) || b.stopEstS
      fuel += work.fuelL
      ve += work.vePct
      t += b.laneS + stopS
    }

    const s: SimStint = {
      id, driver, color: color(driver), from: lap - ran, to: lap, startS: t - ran * b.lapTimeS, endS: t, maxLaps: max,
      tyres: change, tyreAge: first ? Math.max(0, age - ran) : age, stopS, away, wet: cfg.wet === true,
    }
    const start = t
    while (lap - s.from < planned && t < b.remainingS) {
      const lapS = b.lapTimeS + b.tyreDegS * age + b.saveCostS * plan.savePct
      laps = lap + Math.min(1, (b.remainingS - t) / lapS)
      t += lapS
      lapEnds.push(t)
      lap++
      age++
      fuel = Math.max(0, fuel - fuelCons)
      ve = Math.max(0, ve - veCons)
    }
    // Out of time during the stop: that stint is never run.
    if (lap === s.to) break
    s.to = lap
    s.endS = t
    wheel[driver] = (wheel[driver] ?? 0) + t - Math.max(start, 0)
    stints.push(s)
  }

  const alerts: ScenarioAlert[] = stints.filter((s) => s.away).map((s) => ({ kind: 'away', user: s.driver, stint: s.id }))
  if (stints.length) {
    for (const { user } of b.drivers) {
      if (b.driveMaxS > 0 && wheel[user]! > b.driveMaxS) alerts.push({ kind: 'over_max', user })
      if (b.driveMinS > 0 && wheel[user]! < b.driveMinS) alerts.push({ kind: 'under_min', user })
    }
    if (b.tyresAvailable !== null && tyres > b.tyresAvailable) alerts.push({ kind: 'tyres' })
  }
  return { stints, laps, lapEnds, stops: Math.max(0, stints.length - 1), tyres, wheel, alerts }
}

/** Seconds a plan is ahead (> 0) or behind another at the last lap both complete. */
export function gainSeconds(r: SimResult, ref: SimResult): number {
  const n = Math.min(r.lapEnds.length, ref.lapEnds.length)
  return n ? ref.lapEnds[n - 1]! - r.lapEnds[n - 1]! : 0
}

/** Less than this between two plans means nothing. */
const WORTH_S = 2
const MAX_SAVE_PCT = 10

const mapStints = (stints: Record<string, StintConfig>, ids: number[], f: (cfg: StintConfig, k: number) => StintConfig) =>
  ({ ...stints, ...Object.fromEntries(ids.map((id, k) => [id, f(stints[id] ?? {}, k)])) })

const absences = (r: SimResult) => r.stints.filter((s) => s.away).length

/** Other ways to run what is left that beat `current`, best first. One that spares the absent comes before all. */
export function propose(b: ScenarioBase, current: ScenarioPlan): (ScenarioPlan & { name: string })[] {
  const ref = simulate(b, current)
  const last = ref.stints[ref.stints.length - 1]
  if (!last) return []
  const coming = Array.from({ length: last.id - b.stint + 2 }, (_, k) => b.stint + 1 + k)
  const freed = Object.fromEntries(Object.entries(current.stints).map(([id, { laps: _laps, ...cfg }]) => [id, cfg]))
  const out: (ScenarioPlan & { name: string })[] = []
  // Those chosen by hand who are away then give their stint to whoever is next in turn.
  const chosen = ref.stints.filter((s) => s.away && s.id !== b.stint && current.stints[s.id]?.driver).map((s) => s.id)
  const present = { name: 'Selon les disponibilités', stints: mapStints(current.stints, chosen, ({ driver: _driver, ...cfg }) => cfg), savePct: current.savePct }

  if (Object.values(current.stints).some((s) => s.laps)) out.push({ name: 'Relais pleins', stints: freed, savePct: current.savePct })
  out.push({ name: 'Pneus doublés', stints: mapStints(current.stints, coming, (s, k) => ({ ...s, tyres: k % 2 ? '4' : '0' })), savePct: current.savePct })
  if (b.drivers.length > 1) {
    const at = Math.max(0, b.drivers.findIndex((d) => d.user === ref.stints[0]!.driver))
    out.push({ name: 'Doubles relais', stints: mapStints(current.stints, coming, (s, k) => ({ ...s, driver: b.drivers[(at + Math.floor((k + 1) / 2)) % b.drivers.length]!.user })), savePct: current.savePct })
  }
  const full = simulate(b, { stints: freed, savePct: current.savePct })
  for (let p = current.savePct + 0.5; p <= MAX_SAVE_PCT; p += 0.5) {
    if (simulate(b, { stints: freed, savePct: p }).stops >= full.stops) continue
    out.push({ name: `Économie de ${p.toFixed(1).replace('.', ',')} %`, stints: freed, savePct: p })
    break
  }
  const better = out
    .map((p) => ({ p, sim: simulate(b, p) }))
    .map((x) => ({ ...x, gain: gainSeconds(x.sim, ref) }))
    .filter((x) => x.gain > WORTH_S && absences(x.sim) <= absences(ref))
    .sort((x, y) => y.gain - x.gain)
    .map((x) => x.p)
  return absences(simulate(b, present)) < absences(ref) ? [present, ...better] : better
}

/** What the plan asks to save against today's consumption, in %. */
export function targetSavePct(b: ScenarioBase, target: RacePlan['target']): number {
  if (!target) return 0
  return Math.max(0, 100 * (1 - target.fuel_per_lap / b.fuelPerLap), b.vePerLap > 0 ? 100 * (1 - target.ve_per_lap / b.vePerLap) : 0)
}

/** The other track being driven, where what practice measured says nothing. */
export const otherTrack = (s: LiveState, measured: Measured): string | null => {
  const here = s.field?.session.track
  return here && here !== measured.track ? here : null
}

/** From the race being run; without one, from the start of the race with what practice measured, or the settings. */
export function scenarioBase(s: LiveState, plan: RacePlan, team: TeamInfo, nowMs = Date.now()): ScenarioBase {
  const race = raceSettings(s, plan).values
  const input = strategyInputs(s, plan, team, nowMs)
  const live = input?.sessionMode === 'RACE'
  const slopes = splitTyreStints(s.laps, null).flatMap((x) => (x.slope === null ? [] : [x.slope]))
  const tyreDegS = slopes.length ? Math.max(0, median(slopes)!) : race.tyre_deg_s
  const run = input ? s.stints[input.currentStint] : undefined
  const ranLaps = input && run ? Math.max(0, input.currentLap - (run.first_lap - 1)) : 0
  // Tyres kept at the last stops are as old as the stints they did.
  let tyreAge = ranLaps
  for (let id = input?.currentStint ?? 0; id > 0 && tyreChange(plan.stints[id]?.tyres) === 0; id--) tyreAge += s.stints[id - 1]?.laps ?? 0
  const average = s.averages.lap_time ?? 0
  // The average covers the last five laps: about three laps back.
  const lapTimeS = average > 0 ? average - tyreDegS * Math.max(0, tyreAge - 3) : race.lap_time_s
  const { drivers } = driveInputs(s, plan, team)
  const ve = usesVE(s, plan)
  const measured = !live && plan.measured && !otherTrack(s, plan.measured) ? plan.measured : null
  return {
    live,
    lap: live ? input.currentLap : 0,
    stint: live ? input.currentStint : 0,
    ranLaps: live ? ranLaps : 0,
    intoLapS: live ? intoLapSeconds(s.car?.lap_distance_m, s.field?.session.track_length_m, average) : 0,
    remainingS: live ? input.raceTimeRemaining : race.duration_h * 3600,
    driver: live ? input.activeDriver : '',
    lapTimeS: measured?.lap_time_s ?? lapTimeS,
    // Measured laps too few to see the tyres wear say nothing of them: then the setting, not another session's laps.
    tyreDegS: measured ? measured.tyre_deg_s ?? race.tyre_deg_s : tyreDegS,
    tyreAge: live ? tyreAge : 0, saveCostS: race.save_cost_s,
    tankL: race.tank_l,
    fuelPerLap: measured?.fuel_per_lap ?? (s.averages.fuel_per_lap || race.fuel_per_lap),
    fuelNowL: live ? s.car?.fuel_l || null : null,
    vePerLap: measured ? measured.ve_per_lap : ve ? vePercent(s.averages.ve_per_lap) || race.ve_per_lap : 0,
    veNowPct: live ? vePercent(s.car?.ve_fraction ?? null) || null : null,
    laneS: pitLaneLoss(s.laps, s.averages.lap_time) ?? race.lane_s,
    stopTimes: s.env?.pit_stop_times ?? null,
    stopEstS: race.pit_time_s,
    drivers: live ? drivers : drivers.map((d) => ({ ...d, drivenS: 0 })),
    driveMinS: race.drive_min_s,
    driveMaxS: race.drive_max_s,
    tyresUsed: live ? Array.from({ length: input.currentStint }, (_, k) => tyreChange(plan.stints[k + 1]?.tyres)).reduce<number>((a, n) => a + n, 0) : 0,
    tyresAvailable: s.env?.tyres_available ?? null,
    nowMs: live ? nowMs : plan.start_at_ms,
    away: plan.away,
  }
}
