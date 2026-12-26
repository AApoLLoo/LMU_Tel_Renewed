// A fake 6 h Hypercar race, as a pure function of simulated time, sending the same events as the
// server: every screen works without the game, the bridge or an account. Ported from the old
// site's demoRace.ts. Strategy edits stay local to the browser.
import type {
  FieldHistory, FieldLap, FieldStop,
  Averages, Car, Caution, Env, Field, FieldVehicle, ForecastNode, LapRecord, LapSample, PracticeTest, PresenceEntry, RaceResult, Run, Seal, SeasonSession, SiteEvent, Snapshot, Stint,
} from '../protocol'
import type { Lineup, Member } from '../api/client'
import type { RaceSource, TraceSource, TrainingSource } from '../dashboard/context'
import { drivenSeconds } from '../engine/driveTime'
import { bestLap } from '../engine/recap'
import type { LiveStore } from './store'
import type { Circuit } from '../views/map/track'
import type { RacePlan } from '../strategy/plan'

export const DEMO_TEAM: Lineup = { id: 'demo-hypercar', myRole: 'leader' }

const DRIVERS = [
  { user: 'demo-martin', name: 'A. Martin', color: '#4f86ff' },
  { user: 'demo-dubois', name: 'L. Dubois', color: '#c98500' },
  { user: 'demo-moreau', name: 'S. Moreau', color: '#00a3b4' },
]
export const DEMO_MEMBERS: Member[] = DRIVERS.map((d, i) => ({ username: d.user, role: i === 0 ? 'leader' : 'member' }))
/** The account the visitor plays in the demo. */
export const DEMO_ME = DRIVERS[0]!.user

const SESSION_ID = 'demo_RACE'
const TRACK_NAME = 'Demo Circuit'
const TRACK_LENGTH = 5400 // m
const RACE_SECONDS = 6 * 3600
const START_TOD_S = 17 * 3600 // so the race runs into the night
const TANK = 90 // L
const FUEL_PER_LAP = 3.1 // L
const VE_PER_LAP = 0.078 // fraction: energy runs out before fuel, as on a real Hypercar
const STINT_LAPS = 12
const PIT_TIME = 62 // s
const DEMO_PIT_LANE = 24 // s lost driving through the pit lane
const PLAYER = 1
const RAIN_START = 5000 // s of race time
const RAIN_END = 8000
const FORECAST_NODES = 5
const TYRE_DEG = 0.08 // s lost per lap of tyre age
const AVERAGE_LAPS = 5 // as the server
/** Where the demo starts: shortly before the rain, with a few stints behind. */
const START_S = 4500
const TICK_MS = 500

// [driver, class, mean lap time in s]
const CARS: [string, string, number][] = [
  ['Rival Hyper #5', 'Hypercar', 100.2],
  ['Demo Team #7', 'Hypercar', 100.6],
  ['Rival Hyper #12', 'Hypercar', 101.1],
  ['Rival Hyper #50', 'Hypercar', 101.5],
  ['Proto #22', 'LMP2', 106.0],
  ['Proto #28', 'LMP2', 106.4],
  ['Proto #34', 'LMP2', 106.9],
  ['Proto #41', 'LMP2', 107.3],
  ['GT #46', 'LMGT3', 113.0],
  ['GT #54', 'LMGT3', 113.4],
  ['GT #77', 'LMGT3', 113.4],
  ['GT #92', 'LMGT3', 114.5],
]

export const DEMO_PLAN: RacePlan = {
  schema: 1,
  race: {
    duration_h: RACE_SECONDS / 3600, tank_l: TANK, fuel_per_lap: FUEL_PER_LAP, ve_per_lap: VE_PER_LAP * 100,
    pit_time_s: PIT_TIME, drive_min_s: 3600, drive_max_s: 9000,
    lap_time_s: 101, tyre_deg_s: 0.08, lane_s: 24, save_cost_s: 0.1, start_tod_s: START_TOD_S,
  },
  drivers: Object.fromEntries(DRIVERS.map((d) => [d.user, { color: d.color }])),
  stints: {},
  notes: {},
  scenarios: [],
  target: null,
  measured: null,
  away: {},
  start_at_ms: null,
  // What the plan expected of each stint when it started: a touch optimistic, as plans are.
  frozen: {
    session: SESSION_ID,
    stints: Object.fromEntries(Array.from({ length: Math.ceil(RACE_SECONDS / (CARS[PLAYER]![2] * STINT_LAPS)) }, (_, i) => [i, {
      driver: DRIVERS[i % DRIVERS.length]!.user, laps: STINT_LAPS, lapTime: CARS[PLAYER]![2] - 0.2,
      fuelPerLap: 3.0, vePerLap: 7.6, stopS: PIT_TIME - 2,
    }])),
  },
}

// Deterministic lap-to-lap variation, so a given time always gives the same events.
const noise = (seed: number) => Math.sin(seed * 12.9898) * 0.3

const rainAt = (t: number) =>
  t < RAIN_START || t > RAIN_END ? 0 : Math.sin(((t - RAIN_START) / (RAIN_END - RAIN_START)) * Math.PI) * 0.7

// Rivals run their own stint lengths: by class, plus a per-car offset, so they do not all stop together.
const CLASS_STINT: Record<string, number> = { Hypercar: 12, LMP2: 14, LMGT3: 15 }
const stintOf = (car: number) => (car === PLAYER ? STINT_LAPS : (CLASS_STINT[CARS[car]![1]] ?? STINT_LAPS) + (car % 3))

const lapTimeOf = (car: number, lap: number, t: number) =>
  CARS[car]![2] * (1 + rainAt(t) * 0.12) + noise(car * 1000 + lap) + TYRE_DEG * ((lap - 1) % stintOf(car))

// Full-course yellow every 25 min, through LMU's phases: pending, pits closed, pits open, resume.
const YELLOW_EVERY = 1500
const YELLOW_FOR = 240
const yellowsUntil = (t: number): Caution[] =>
  Array.from({ length: Math.floor(t / YELLOW_EVERY) + 1 }, (_, i) => ({ from_s: i * YELLOW_EVERY, to_s: i * YELLOW_EVERY + YELLOW_FOR > t ? null : i * YELLOW_EVERY + YELLOW_FOR }))
const yellowPhaseAt = (t: number) => {
  const c = t % YELLOW_EVERY
  return c < 30 ? 1 : c < 90 ? 2 : c < 210 ? 4 : c < YELLOW_FOR ? 6 : 0
}

// Distance covered at mean pace; cars start a few metres apart on the grid.
// GT #77 fights GT #54 all race: same pace, passing and passed again every few minutes.
const FIGHTER = 10
const distOf = (car: number, t: number) =>
  Math.max(0, (t * TRACK_LENGTH) / CARS[car]![2] - car * 15 + (car === FIGHTER ? 60 * Math.sin(t / 60) : 0))
/** Race time when a car has covered `d` metres (inverse of distOf). */
const timeAtDist = (car: number, d: number) => ((d + car * 15) * CARS[car]![2]) / TRACK_LENGTH
const myLaps = (t: number) => Math.floor(distOf(PLAYER, t) / TRACK_LENGTH)
const driverOf = (lap: number) => DRIVERS[Math.floor((lap - 1) / STINT_LAPS) % DRIVERS.length]!
const activeAt = (t: number) => driverOf(myLaps(t) + 1)

// Wear left after k laps on a set; the rear left wears fastest.
const wornBy = (k: number): [number, number, number, number] => [1 - k * 0.012, 1 - k * 0.012, 1 - k * 0.014, 1 - k * 0.013]

// Rough S1/S2/S3 split of a lap time.
const splitLap = (t: number | null): [number, number, number] | [null, null, null] =>
  t === null ? [null, null, null] : [t * 0.33, t * 0.36, t * 0.31]

function lapRecord(n: number): LapRecord {
  return {
    session_id: SESSION_ID,
    lap: n,
    driver: driverOf(n).user,
    // A pit lap also takes the stop and the pit lane.
    lap_time: lapTimeOf(PLAYER, n, n * CARS[PLAYER]![2]) + (n % STINT_LAPS === 0 ? PIT_TIME + DEMO_PIT_LANE : 0),
    fuel_used: FUEL_PER_LAP + noise(n) * 0.1,
    ve_used: VE_PER_LAP + noise(n + 7) * 0.003,
    invalidated: false,
    pit_lap: n % STINT_LAPS === 0,
    sectors_s: splitLap(lapTimeOf(PLAYER, n, n * CARS[PLAYER]![2])),
    // Wear of the set at the end of the lap; the stop at the end of a pit lap puts new tyres on.
    tyre_wear: n % STINT_LAPS === 0 ? [1, 1, 1, 1] : wornBy(n % STINT_LAPS),
    stationary_s: n % STINT_LAPS === 0 ? PIT_TIME : null,
  }
}

const lapsUntil = (t: number) => Array.from({ length: myLaps(t) }, (_, i) => lapRecord(i + 1))

// Drivers change at every stop here, so grouping by driver gives the server's stints.
function stintsOf(laps: LapRecord[]): Stint[] {
  const out: Stint[] = []
  for (const l of laps) {
    const cur = out[out.length - 1]
    if (cur && cur.driver === l.driver) {
      cur.last_lap = l.lap
      cur.laps++
    } else out.push({ driver: l.driver, first_lap: l.lap, last_lap: l.lap, laps: 1 })
  }
  return out
}

function averagesOf(laps: LapRecord[]): Averages {
  const last = laps.filter((l) => !l.invalidated && !l.pit_lap).slice(-AVERAGE_LAPS)
  const mean = (f: (l: LapRecord) => number | null) =>
    last.length ? last.reduce((sum, l) => sum + (f(l) ?? 0), 0) / last.length : null
  return { fuel_per_lap: mean((l) => l.fuel_used), ve_per_lap: mean((l) => l.ve_used), lap_time: mean((l) => l.lap_time), laps_used: last.length }
}

function presenceAt(t: number): PresenceEntry[] {
  const active = activeAt(t).user
  const inPits = fieldAt(t).vehicles.find((v) => v.is_player)?.in_pits ?? false
  return DRIVERS.map((d) => ({
    user: d.user,
    state: d.user === active ? (inPits ? 'pit' : 'driving') : 'idle',
    in_game_name: d.name,
    last_seen_ms: t * 1000,
  }))
}

/** [where on the lap, 0–1; slowest speed in km/h; degrees turned] */
const DEMO_CORNERS: [number, number, number][] = [[0.1, 95, 100], [0.27, 160, 45], [0.4, 70, 120], [0.58, 125, -75], [0.75, 185, 50], [0.9, 105, 120]]
const CORNER_M = 110
const OUTLINE = 540

/** The circuit, walked along its corners; what is left to close the loop is spread over the lap. */
const demoOutline = (() => {
  const step = TRACK_LENGTH / OUTLINE
  const points = [{ x: 0, z: 0 }]
  for (let i = 0; i < OUTLINE; i++) {
    const d = (i + 0.5) * step
    const heading = DEMO_CORNERS.reduce((a, [at, , deg]) => a + deg * Math.min(1, Math.max(0, (d - at * TRACK_LENGTH) / (2 * CORNER_M) + 0.5)), 0)
    const p = points[i]!
    points.push({ x: p.x + step * Math.cos((heading * Math.PI) / 180), z: p.z - step * Math.sin((heading * Math.PI) / 180) })
  }
  const end = points[OUTLINE]!
  return points.map((p, i) => ({ x: p.x - (end.x * i) / OUTLINE, z: p.z - (end.z * i) / OUTLINE }))
})()

const trackXZ = (frac: number) => {
  const at = Math.min(1, Math.max(0, frac)) * OUTLINE
  const a = demoOutline[Math.floor(at)]!
  const b = demoOutline[Math.min(OUTLINE, Math.floor(at) + 1)]!
  const f = at - Math.floor(at)
  return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f }
}

function fieldAt(t: number): Field {
  const dist = CARS.map((_, i) => distOf(i, t))
  const order = dist.map((d, i) => ({ d, i })).sort((a, b) => b.d - a.d)
  const leaderDist = order[0]!.d
  const vehicles: FieldVehicle[] = order.map(({ d, i }, rank) => {
    const [driver, cls, meanLap] = CARS[i]!
    const laps = Math.floor(d / TRACK_LENGTH)
    const frac = d / TRACK_LENGTH - laps
    const ahead = rank > 0 ? order[rank - 1]!.d : d
    const pace = TRACK_LENGTH / meanLap // m/s
    const stint = stintOf(i)
    const inPits = laps % stint === stint - 1 && frac > 0.95
    return {
      id: i,
      is_player: i === PLAYER,
      driver,
      vehicle: driver,
      class: cls,
      position: rank + 1,
      class_position: order.slice(0, rank + 1).filter((o) => CARS[o.i]![1] === cls).length,
      laps,
      best_lap_s: laps > 0 ? meanLap - 0.6 - 0.01 * Math.floor(laps / 4) : null,
      last_lap_s: laps > 0 ? lapTimeOf(i, laps, t) : null,
      last_sectors_s: laps > 0 ? splitLap(lapTimeOf(i, laps, t)) : [null, null, null],
      estimated_lap_s: meanLap,
      gap_leader_s: (leaderDist - d) / pace,
      gap_next_s: (ahead - d) / pace,
      laps_behind_leader: Math.floor((leaderDist - d) / TRACK_LENGTH),
      laps_behind_next: Math.floor((ahead - d) / TRACK_LENGTH),
      lap_distance_m: frac * TRACK_LENGTH,
      sector: frac < 1 / 3 ? 1 : frac < 2 / 3 ? 2 : 0,
      in_pits: inPits,
      in_garage: false,
      pit_state: inPits ? 3 : 0,
      pit_stops: Math.floor(laps / stint),
      penalties: 0,
      stint_laps: laps % stint,
      finish_status: t >= RACE_SECONDS ? 1 : 0,
      fuel_fraction: null,
      blue_flag: false,
      lap_start_s: null,
      ...trackXZ(frac),
    }
  })
  const rain = rainAt(t)
  const yellow = yellowPhaseAt(t)
  return {
    session: {
      kind: 'race',
      track: TRACK_NAME,
      track_length_m: TRACK_LENGTH,
      elapsed_s: t,
      end_s: RACE_SECONDS,
      remaining_s: Math.max(0, RACE_SECONDS - t),
      max_laps: null,
      game_phase: t >= RACE_SECONDS ? 8 : yellow > 0 ? 6 : 5,
      yellow_flag_state: yellow,
      sector_flags: [0, 0, 0],
      track_limits_steps_per_point: 1,
      track_limits_steps_per_penalty: 4,
      time_of_day_s: START_TOD_S + t,
      ambient_c: 22 - rain * 4,
      track_c: 34 - rain * 10,
      raining: rain,
      cloud_coverage: Math.min(1, 0.3 + rain),
      wetness_avg: Math.min(1, rain * 1.2),
      wetness_min: 0,
      wetness_max: Math.min(1, rain * 1.4),
      wind: { x: 3.2, y: 0, z: 0 },
      grip_level: 3,
    },
    vehicles,
  }
}

const four = <T,>(v: T): [T, T, T, T] => [v, v, v, v]

/** Race time when a stint of the player's car starts. */
const stintStart = (stint: number) => stint * STINT_LAPS * CARS[PLAYER]![2]
/** Tyres only change at a stop: the car stays on the compound chosen when its stint started. */
const compoundOf = (stint: number) => (rainAt(stintStart(stint)) > 0.2 ? 'WET' : 'MEDIUM')

function carAt(t: number): Car {
  const laps = myLaps(t)
  const lapsInStint = (distOf(PLAYER, t) / TRACK_LENGTH) % STINT_LAPS
  const frac = distOf(PLAYER, t) / TRACK_LENGTH - laps
  const wave = Math.cos(frac * 2 * Math.PI * 5)
  const speed = 190 + 110 * wave
  const braking = wave < -0.6
  const wear = 1 - 0.006 * lapsInStint
  const compound = compoundOf(Math.floor(laps / STINT_LAPS))
  return {
    lap: laps,
    lap_distance_m: frac * TRACK_LENGTH,
    gear: Math.min(7, Math.max(1, Math.round(speed / 45))),
    rpm: 5000 + speed * 12,
    max_rpm: 9000,
    speed_kmh: speed,
    inputs: { throttle: braking ? 0 : 1, brake: braking ? 0.8 : 0, clutch: 0, steering: Math.sin(frac * 2 * Math.PI * 5) * 0.3 },
    fuel_l: TANK - FUEL_PER_LAP * lapsInStint,
    fuel_capacity_l: TANK,
    ve_fraction: 1 - VE_PER_LAP * lapsInStint,
    oil_temp_c: 102,
    water_temp_c: 86 - rainAt(t) * 4,
    turbo_kpa: null,
    engine_torque_nm: null,
    steering_torque_nm: null,
    local_velocity: null,
    local_acceleration: null,
    tyres: {
      surface_c: [90, 89, 86, 85],
      carcass_c: [92, 91, 88, 87],
      inner_layer_c: [94, 93, 90, 89],
      pressure_kpa: [172, 172, 168, 168],
      wear: [wear, wear, wear - 0.01, wear - 0.01],
      compound: four(compound),
      flat: four(false),
      detached: four(false),
      optimal_c: four(90),
    },
    brakes: { temp_c: [braking ? 650 : 420, braking ? 640 : 410, 380, 370], wear: [0.92, 0.92, 0.95, 0.95], rear_bias: 0.46 },
    electronics: {
      tc: 4, tc_max: 11, tc_slip: 3, tc_cut: 5, abs: 2, abs_max: 9, motor_map: 3, brake_migration: 1,
      anti_sway_front: 4, anti_sway_rear: 3, tc_active: false, abs_active: braking, speed_limiter_active: false,
      headlights: false, wiper_state: rainAt(t) > 0 ? 1 : 0,
    },
    hybrid: { battery_fraction: 0.6, motor_rpm: 9000, motor_torque_nm: 120, motor_temp_c: 70, motor_state: braking ? 3 : 2, regen_kw: braking ? 180 : 0, soc: 0.6, lift_and_coast: 0 },
    damage: { dents: [0, 0, 0, 0, 0, 0, 0, 0], overheating: false, aero: 0, suspension: [0, 0, 0, 0] },
    delta_best_s: noise(laps) * 0.8,
    lap_invalidated: false,
    gap_car_ahead_s: 1.8,
    gap_car_behind_s: 2.6,
    track_limits_steps: Math.floor(laps / 9) % 4,
  }
}

const setting = (key: string, value: number, max: number, text: string) => ({ key, value, min: 0, max, text })
const DEMO_SETUP = [
  setting('VM_REAR_WING', 1, 6, '6.0 deg'), setting('VM_BRAKE_BALANCE', 26, 56, '50.5:49.5'), setting('VM_BRAKE_DUCTS', 0, 10, 'Open'),
  setting('VM_TRACTIONCONTROLMAP', 7, 11, '7'), setting('VM_ANTILOCKBRAKESYSTEMMAP', 9, 9, '9'), setting('VM_FRONT_ANTISWAY', 6, 18, 'P6'), setting('VM_REAR_ANTISWAY', 2, 18, 'P2'),
  ...['FL', 'FR', 'RL', 'RR'].flatMap((w, i) => [
    setting(`WM_PRESSURE-W_${w}`, 0, 74, '136 kPa'), setting(`WM_CAMBER-W_${w}`, i < 2 ? 30 : 22, i < 2 ? 32 : 28, i < 2 ? '-2.0 deg' : '-1.6 deg'),
    setting(`WM_RIDEHEIGHT-W_${w}`, i < 2 ? 6 : 18, i < 2 ? 35 : 50, i < 2 ? '5.6 cm' : '6.8 cm'),
  ]),
]

function envAt(t: number): Env {
  // LMU forecast nodes, evenly spread over the race.
  const nodeLen = RACE_SECONDS / FORECAST_NODES
  const race: ForecastNode[] = Array.from({ length: FORECAST_NODES }, (_, k) => {
    const rainy = k * nodeLen < RAIN_END && (k + 1) * nodeLen > RAIN_START
    return { start_fraction: k / FORECAST_NODES, sky: rainy ? 4 : 1, temp_c: rainy ? 18 : 22, rain_chance: rainy ? 80 : 5, humidity: rainy ? 85 : 60, wind_kmh: 14.4, wind_direction: 4 }
  })
  return {
    time_scale: 1,
    private_qualifying: 0,
    track_clock_s: START_TOD_S + t,
    ve_current: null,
    ve_max: null,
    expected_fuel_per_lap: FUEL_PER_LAP,
    expected_ve_per_lap: null,
    penalty_time_s: 0,
    steering_wheel_range_deg: 450,
    pit_estimate: { penalties: 0, total: PIT_TIME },
    stint_usage: null,
    forecast: { practice: [], qualify: [], race },
    pit_stop_times: {
      fuel_fill_lps: 3.4, fuel_insert_s: 1, fuel_remove_s: 1, fuel_concurrent: true,
      ve_fill_pct_s: 2.5, ve_insert_s: null, ve_remove_s: null, ve_concurrent: true,
      four_tyres_s: 12, two_tyres_s: 4.5, tyres_concurrent: false, driver_change_s: 25, driver_concurrent: true,
    },
    tyres_available: 56,
    tyres_new: 40,
    compounds: [{ name: 'Medium', optimal_c: 90 }, { name: 'Wet', optimal_c: 50 }],
    setup: DEMO_SETUP,
    contacts: [{ driver: 'GT #46', with: 'Immovable', at_s: 1260 }],
  }
}

/** Every car's laps and stops up to `t`, as the server would have recorded them from the field. */
function fieldHistoryAt(t: number): FieldHistory {
  const laps: FieldLap[] = []
  const stops: FieldStop[] = []
  CARS.forEach(([driver, cls], i) => {
    const done = Math.floor(distOf(i, t) / TRACK_LENGTH)
    const stint = stintOf(i)
    for (let n = 1; n <= done; n++) {
      const at = timeAtDist(i, n * TRACK_LENGTH)
      laps.push({ vehicle_id: i, vehicle: driver, driver, class: cls, lap: n, lap_time: lapTimeOf(i, n, at), pit: n % stint === 0, sectors_s: splitLap(lapTimeOf(i, n, at)), end_s: at })
      // The car is in the pits from 95 % of the lap before; the stop is known once it leaves, at the line.
      if (n % stint === 0) stops.push({ vehicle_id: i, vehicle: driver, lap: n, pit_in_s: timeAtDist(i, (n - 0.05) * TRACK_LENGTH), pit_out_s: at })
    }
  })
  return { laps, stops }
}

export function demoSnapshot(raceSeconds: number): Snapshot {
  const t = raceSeconds
  const laps = lapsUntil(t)
  return {
    session: { session_id: SESSION_ID, kind: 'race', track: TRACK_NAME, started_at_ms: 0 },
    laps,
    stints: stintsOf(laps),
    averages: averagesOf(laps),
    presence: presenceAt(t),
    active_driver: activeAt(t).user,
    strategy: { version: 1, plan: DEMO_PLAN, edited_by: DEMO_ME },
    chat: [],
    car: carAt(t),
    field: fieldAt(t),
    env: envAt(t),
    field_history: fieldHistoryAt(t),
    cautions: yellowsUntil(t),
  }
}

/** What the server would send between two race times: new laps, then the live data at `toS`. */
export function demoEvents(fromS: number, toS: number): SiteEvent[] {
  const events: SiteEvent[] = []
  const from = myLaps(fromS)
  const laps = lapsUntil(toS)
  if (laps.length > from) {
    for (const l of laps.slice(from)) events.push({ t: 'lap', ...l })
    events.push({ t: 'stints', stints: stintsOf(laps) }, { t: 'averages', ...averagesOf(laps) })
  }
  if (Math.floor(myLaps(toS) / STINT_LAPS) > Math.floor(from / STINT_LAPS)) events.push({ t: 'run_started', session_id: SESSION_ID, first_lap: myLaps(toS) + 1 })
  if (activeAt(fromS) !== activeAt(toS)) events.push({ t: 'active_driver', name: activeAt(toS).user })
  events.push({ t: 'presence', drivers: presenceAt(toS) })
  const before = fieldHistoryAt(fromS)
  const after = fieldHistoryAt(toS)
  const key = (x: { vehicle_id: number; lap: number }) => `${x.vehicle_id}:${x.lap}`
  const known = new Set(before.laps.map(key))
  const knownStops = new Set(before.stops.map(key))
  for (const l of after.laps) if (!known.has(key(l))) events.push({ t: 'field_lap', ...l })
  for (const st of after.stops) if (!knownStops.has(key(st))) events.push({ t: 'field_stop', ...st })
  events.push({ t: 'car', ...carAt(toS) }, { t: 'field', ...fieldAt(toS) }, { t: 'env', ...envAt(toS) })
  return events
}

/** Race time a minute before the flag. */
export const DEMO_FINISH_S = RACE_SECONDS - 60

/** Plays the race into the store at `speed` simulated seconds per real second. */
export function startDemo(store: LiveStore, speed = 5, startS = START_S): { stop(): void; editStrategy(baseVersion: number, plan: unknown): void } {
  let t = startS
  store.apply({ t: 'welcome', role: 'leader' }, Date.now())
  store.apply({ t: 'snapshot', ...demoSnapshot(t) }, Date.now())
  store.setStatus('live')
  const timer = setInterval(() => {
    const next = Math.min(RACE_SECONDS, t + (speed * TICK_MS) / 1000)
    for (const e of demoEvents(t, next)) store.apply(e, Date.now())
    t = next
  }, TICK_MS)
  return {
    stop() {
      clearInterval(timer)
      store.setStatus('idle')
    },
    editStrategy(_baseVersion, plan) {
      const version = store.getState().strategy.version + 1
      store.apply({ t: 'strategy', version, plan, edited_by: DEMO_ME }, Date.now())
    },
  }
}

/** The demo circuit's positions along one lap, as the map would get from a recorded lap. */
export function demoTrack(): { x: number; z: number; d: number }[] {
  return Array.from({ length: OUTLINE }, (_, i) => ({ ...trackXZ(i / OUTLINE), d: (i / OUTLINE) * TRACK_LENGTH }))
}

export function demoCircuit(): Circuit {
  // Beside the finish line, towards the middle of the circuit.
  const points = demoTrack()
  const [cx, cz] = [points.reduce((s, p) => s + p.x, 0) / points.length, points.reduce((s, p) => s + p.z, 0) / points.length]
  const pit = Array.from({ length: 15 }, (_, i) => trackXZ((0.95 + i * 0.005) % 1)).map((p) => {
    const inward = 60 / Math.hypot(cx - p.x, cz - p.z)
    return { x: p.x + (cx - p.x) * inward, z: p.z + (cz - p.z) * inward }
  })
  return { points, pit, sectors: [TRACK_LENGTH / 3, (2 * TRACK_LENGTH) / 3] }
}

// Recorded lap traces for the Traces tab: six corners, each driver with his own habits, and a touch of lap-to-lap noise.
const TRACE_STEP_M = 5
const TOP_SPEED_KMH = 300
const BRAKE_MS2 = 28
const ACCEL_MS2 = 7
const APEX_M = 30

/** Lap trace of the player's car: braking down to each corner, a short apex, then accelerating out, capped at top speed. */
export function demoLapTrace(lap: number, driver: string): LapSample[] {
  const who = Math.max(0, DRIVERS.findIndex((d) => d.user === driver))
  // Each driver brakes a few metres earlier in some corners and carries less speed in others; each lap gets one corner wrong.
  const slip = lap % DEMO_CORNERS.length
  const corners = DEMO_CORNERS.map(([at, min], k) => ({
    at: at * TRACK_LENGTH,
    early: ((who + k) % 3) * 6 + Math.abs(noise(lap * 7 + k)) * 6 + (k === slip ? 20 : 0),
    min: (min - ((who * 2 + k) % 4) * 1.5 + noise(lap * 3 + k) * 2 - (k === slip ? 7 : 0)) / 3.6,
    late: k === slip ? 25 : 0,
  }))
  const top = TOP_SPEED_KMH / 3.6
  const tyre = [82, 80, 87, 85]
  const disc = [390, 380, 330, 325]
  const out: LapSample[] = []
  for (let d = 0; d <= TRACK_LENGTH; d += TRACE_STEP_M) {
    let v = top
    let braking = false
    let apex = false
    for (const c of corners) {
      const end = c.at - c.early
      const before = end - d
      const after = d - (c.at + APEX_M + c.late)
      const w = before >= 0 ? Math.sqrt(c.min ** 2 + 2 * BRAKE_MS2 * before) : after >= 0 ? Math.sqrt(c.min ** 2 + 2 * ACCEL_MS2 * after) : c.min
      if (w < v) {
        v = w
        braking = before >= 0
        apex = before < 0 && after < 0
      }
    }
    const throttle = braking ? 0 : apex ? 0.35 : 1
    const kmh = v * 3.6
    const brake = braking && kmh < TOP_SPEED_KMH - 1 ? 1 : 0
    // rad/m: each corner is turned in over 2 × CORNER_M, eased at both ends.
    const curve = DEMO_CORNERS.reduce((sum, [at, , deg]) => sum + ((deg * Math.PI) / 180 / CORNER_M) * Math.cos((Math.PI / 2) * Math.min(1, Math.abs(d - at * TRACK_LENGTH) / CORNER_M)) ** 2, 0)
    const latG = (v * v * curve) / 9.81
    const longG = brake ? -BRAKE_MS2 / 9.81 : throttle === 1 && v < top ? ACCEL_MS2 / 9.81 : 0
    const aero = 3.6 * v * v // N
    const front = aero * (0.44 - 0.012 * longG)
    const side = (w: number) => (w % 2 === 0 ? 1 : -1) // + on the left, loaded when turning right
    const isFront = (w: number) => w < 2
    const each = (f: (w: number) => number): [number, number, number, number] => [f(0), f(1), f(2), f(3)]
    const load = each((w) => Math.max(200, 2550 + (isFront(w) ? front : aero - front) / 2 + side(w) * latG * 1100 - (isFront(w) ? 1 : -1) * longG * 700))
    for (let w = 0; w < 4; w++) {
      const work = load[w]! * (Math.abs(latG) + Math.abs(longG) * 0.5)
      tyre[w]! += (78 + (isFront(w) ? 0 : 5) + work / 900 - tyre[w]!) * 0.012
      disc[w]! += brake * (isFront(w) ? 11 : 8) - (disc[w]! - 180) * 0.00013 * v
    }
    const age = ((lap - 1) % STINT_LAPS) + d / TRACK_LENGTH
    out.push({
      distance_m: d, speed_kmh: kmh, ...trackXZ(d / TRACK_LENGTH),
      throttle, brake, throttle_raw: throttle, brake_raw: brake, clutch_raw: out.length < 3 ? 0.2 : 0, steering: Math.max(-1, Math.min(1, curve * 28)),
      gear: Math.min(7, Math.max(1, Math.ceil(kmh / 45))), rpm: 6000 + (kmh % 45) * 60,
      fuel_l: TANK - age * FUEL_PER_LAP, ve_fraction: 1 - age * VE_PER_LAP, tyre_wear: each((w) => 1 - age * (isFront(w) ? 0.011 : 0.013)),
      drag: 0.95 * v * v, downforce_front: front, downforce_rear: aero - front,
      suspension_deflection: each((w) => load[w]! / 260000), ride_height: each((w) => (isFront(w) ? 0.052 : 0.064) - load[w]! / 420000),
      suspension_force: each((w) => load[w]! * 1.15), brake_temp_c: each((w) => disc[w]!), brake_pressure: each((w) => brake * (isFront(w) ? 0.56 : 0.44)),
      lateral_force: each((w) => (load[w]! * latG) / 2.6), longitudinal_force: each((w) => (longG < 0 || !isFront(w) ? load[w]! * longG * 0.3 : 0)),
      tyre_load: load, tyre_carcass_c: each((w) => tyre[w]!), tyre_inner_layer_c: each((w) => tyre[w]! + 6),
    })
  }
  return out
}

/** The demo's recorded laps, read from what the store holds now: every timed lap has its trace. */
export function demoTraces(store: LiveStore): TraceSource {
  const recorded = () => store.getState().laps.filter((l) => l.lap_time !== null && l.lap_time > 0)
  return {
    sessions: () => Promise.resolve([{ id: SESSION_ID, kind: 'race', track: TRACK_NAME, started_at_ms: 0, laps: recorded().length }]),
    laps: () => Promise.resolve(recorded().map((l) => ({
      lap: l.lap, driver_name: l.driver, lap_time: l.lap_time, invalidated: l.invalidated,
      avg_speed_kmh: (TRACK_LENGTH / l.lap_time!) * 3.6, sample_count: TRACK_LENGTH / TRACE_STEP_M + 1, has_samples: true,
    }))),
    lap: (_session, n) => {
      const l = recorded().find((x) => x.lap === n)
      if (!l) return Promise.reject(new Error(`Tour ${n} inconnu`))
      return Promise.resolve({
        session_id: SESSION_ID, lap: n, driver_name: l.driver, lap_time: l.lap_time, invalidated: l.invalidated,
        avg_speed_kmh: (TRACK_LENGTH / l.lap_time!) * 3.6, samples: demoLapTrace(n, l.driver),
      })
    },
  }
}

/** The same race once run, a week ago: to see it again and make its picture. */
export function demoRaces(): RaceSource {
  const summary = { session_id: 'demo_KEPT', kind: 'race' as const, track: TRACK_NAME, started_at_ms: Date.now() - 7 * 86_400_000 }
  const { laps, stints, field, field_history, cautions } = demoSnapshot(RACE_SECONDS)
  const us = field!.vehicles.find((v) => v.is_player)!
  const result: RaceResult = {
    finish_status: 1, position: us.position, class_position: us.class_position, cars: CARS.length, class_cars: CARS.filter((c) => c[1] === us.class).length,
    laps: us.laps, vehicle_id: us.id, vehicle: us.vehicle, class: us.class, ended_at_ms: summary.started_at_ms + RACE_SECONDS * 1000,
  }
  const driven = drivenSeconds(laps)
  const race: SeasonSession = {
    ...summary, result, best_lap_s: bestLap(laps)?.lap_time ?? null,
    drivers: DRIVERS.map(({ user }) => ({ driver: user, laps: laps.filter((l) => l.driver === user).length, driven_s: driven[user] ?? 0 })),
  }
  // A lap more in each stint than what was run.
  const stops = stints.slice(0, -2).map((_, i) => (i + 1) * (STINT_LAPS + 1))
  const seal: Seal = { session_id: summary.session_id, track: TRACK_NAME, at_ms: summary.started_at_ms, lap: 0, opened: true, over: true, plan: { stops, laps: laps.length }, stops: [], laps: laps.length, class_position: us.class_position }
  return {
    season: () => Promise.resolve([race]),
    load: () => Promise.resolve({ session: summary, laps, stints, field: field_history!, cautions, result, plan: DEMO_PLAN, seal }),
  }
}

/** Each stint of the demo's race is a run; what is written about them stays in this tab. */
export function demoTraining(store: LiveStore): TrainingSource {
  const said = new Map<number, { name?: string; note?: string }>([[0, { name: 'Base' }], [2, { name: 'Aileron +1', note: 'Plus stable au freinage, un peu lente en ligne droite.' }]])
  const attached = new Map([[1, 1]])
  let tests: PracticeTest[] = [
    { id: 1, goal: 'long_run', name: 'Relais long', laps: 12, state: 'done' },
    { id: 2, goal: 'saving', name: 'Lever avant le freinage', laps: 8, state: 'active' },
    { id: 3, goal: 'pace', name: 'Rythme', laps: 5, state: 'todo' },
  ]
  let seen = Infinity
  const current = () => Math.floor(store.getState().laps.length / STINT_LAPS)
  /** The run that just started takes the active test. */
  const follow = () => {
    if (!store.getState().session) return
    const now = current()
    const active = tests.find((t) => t.state === 'active')
    if (now > seen && active) {
      attached.set(now, active.id)
      tests = tests.map((t) => (t === active ? { ...t, state: 'done' } : t))
    }
    seen = now
  }
  const answer = () => Promise.resolve(tests)
  const change = (next: PracticeTest[]) => {
    tests = next
    return answer()
  }
  return {
    load() {
      follow()
      const runs = Array.from({ length: current() + 1 }, (_, k): Run => ({
        session_id: SESSION_ID, first_lap: k === 0 ? 0 : k * STINT_LAPS + 1, vehicle: CARS[PLAYER]![0], class: CARS[PLAYER]![1],
        compound: compoundOf(k), fuel_l: TANK, wetness: rainAt(stintStart(k)), setup: k < 2 ? DEMO_SETUP : DEMO_SETUP.map((s) => (s.key === 'VM_REAR_WING' ? { ...s, value: 2, text: '7.0 deg' } : s)), left_s: stintStart(k),
        name: '', note: '', ...said.get(k), test_id: attached.get(k) ?? null,
      }))
      return Promise.resolve({ laps: store.getState().laps, runs })
    },
    say(_session, firstLap, words) {
      const k = Math.floor(firstLap / STINT_LAPS)
      said.set(k, { ...said.get(k), ...words })
      return Promise.resolve()
    },
    tests() {
      follow()
      return answer()
    },
    addTest: (t) => change([...tests, { ...t, id: Math.max(0, ...tests.map((x) => x.id)) + 1, state: 'todo' }]),
    setTest: (id, state) => change(tests.map((t) => (t.id === id ? { ...t, state } : state === 'active' && t.state === 'active' ? { ...t, state: 'todo' } : t))),
    removeTest: (id) => change(tests.filter((t) => t.id !== id)),
  }
}
