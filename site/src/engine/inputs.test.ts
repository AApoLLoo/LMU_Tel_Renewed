import type { Car, Env, Snapshot } from '../protocol'
import { DEMO_MEMBERS, DEMO_PLAN, demoSnapshot } from '../live/demo'
import { createLiveStore, type LiveState } from '../live/store'
import { DEFAULT_PLAN, parsePlan, setStint } from '../strategy/plan'
import { cautionInputs, driveInputs, fuelToAdd, nextStopFuel, pitTimeSeconds, playerClass, raceSettings, rainInputs, strategyInputs, vePercent } from './inputs'
import { pitLaneLoss } from './pitLane'
import { calculateStrategy, pitLossSeconds } from './strategyEngine'

const team = { members: DEMO_MEMBERS.map((m) => m.username) }

function stateAt(t: number, over: Partial<Snapshot> = {}): LiveState {
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(t), ...over }, 0)
  return store.getState()
}

test('pit_time_from_estimate_total_seconds', () => {
  const env = (pit_estimate: unknown) => ({ pit_estimate }) as Env
  expect(pitTimeSeconds(env({ penalties: 10.0, total: 42.5 }))).toBe(42.5)
  expect(pitTimeSeconds(env(null))).toBeNull()
  expect(pitTimeSeconds(env({}))).toBeNull()
  expect(pitTimeSeconds(env({ total: 'x' }))).toBeNull()
  expect(pitTimeSeconds(env({ total: -3 }))).toBeNull()
  expect(pitTimeSeconds(null)).toBeNull()
})

test('ve_fraction_to_percent', () => {
  expect(vePercent(0.425)).toBeCloseTo(42.5)
  expect(vePercent(null)).toBeNull()
})

test('fuel_to_add_never_above_tank', () => {
  const car = { fuel_l: 80, fuel_capacity_l: 90 } as Car
  const plan = setStint(DEFAULT_PLAN, 3, { fuel: 'FULL' })
  expect(fuelToAdd(plan, car, 3)).toBe(10)
  expect(fuelToAdd(setStint(DEFAULT_PLAN, 3, { fuel: 200 }), car, 3)).toBe(10)
  expect(fuelToAdd(setStint(DEFAULT_PLAN, 3, { fuel: 50 }), car, 3)).toBe(0)
  expect(fuelToAdd(setStint(DEFAULT_PLAN, 3, { fuel: 85 }), car, 3)).toBe(5)
  expect(fuelToAdd(DEFAULT_PLAN, car, 3)).toBeNull()
  expect(fuelToAdd(plan, null, 3)).toBeNull()
})

test('inputs_null_until_car_and_field', () => {
  const noCar = stateAt(4500, { car: null })
  const noField = stateAt(4500, { field: null })
  for (const s of [noCar, noField]) {
    expect(strategyInputs(s, DEMO_PLAN, team)).toBeNull()
    expect(cautionInputs(s, DEMO_PLAN, team)).toBeNull()
    expect(rainInputs(s)).toBeNull()
  }
  expect(strategyInputs(stateAt(4500), DEMO_PLAN, team)).not.toBeNull()
  // Drive time needs only the laps.
  expect(driveInputs(noCar, DEMO_PLAN, team).drivers).toHaveLength(3)
})

test('without_a_lineup_the_drivers_are_those_seen', () => {
  const s = stateAt(4500)
  const [first, second] = [...new Set(s.laps.map((l) => l.driver))]
  const names = (over: Partial<LiveState>) => driveInputs({ ...s, ...over }, DEFAULT_PLAN, { members: [] }).drivers.map((d) => d.user)
  expect(names({ laps: s.laps.filter((l) => l.driver === first), activeDriver: second! })).toEqual([first, second])
  expect(names({ laps: [], activeDriver: null })).toEqual([])
  const drivers = driveInputs(s, DEFAULT_PLAN, { members: [] }).drivers
  expect(new Set(drivers.map((d) => d.color)).size).toBe(drivers.length)
  expect(drivers[0]!.drivenS).toBeGreaterThan(0)
})

test('averages_come_from_server', () => {
  const s = { ...stateAt(4500), averages: { fuel_per_lap: 2.75, ve_per_lap: 0.06, lap_time: 99.5, laps_used: 5 } }
  const input = strategyInputs(s, DEMO_PLAN, team)!
  expect(input.fuelAvgCons).toBe(2.75)
  expect(input.veAvgCons).toBeCloseTo(6)
  expect(input.avgLapTimeSeconds).toBe(99.5)
  expect(input.strategyEstPitTime).toBe(62)
  expect(input.activeDriver).toBe('demo-martin')
  expect(input.drivers.map((d) => d.color)).toEqual(['#4f86ff', '#c98500', '#00a3b4'])
})

const hasNaN = (v: unknown): boolean =>
  typeof v === 'number' ? Number.isNaN(v) : typeof v === 'object' && v !== null ? Object.values(v).some(hasNaN) : false

test('no_nan_with_empty_laps', () => {
  const s = stateAt(0)
  expect(s.laps).toEqual([])
  const input = strategyInputs(s, DEFAULT_PLAN, team)!
  expect(hasNaN(input)).toBe(false)
  expect(hasNaN(calculateStrategy(input))).toBe(false)
  expect(hasNaN(cautionInputs(s, DEFAULT_PLAN, team))).toBe(false)
  expect(hasNaN(rainInputs(s))).toBe(false)
  expect(hasNaN(driveInputs(s, DEFAULT_PLAN, team))).toBe(false)
})

test('next_stop_fuel_from_laps_or_plan', () => {
  // 30 L now, 10 laps at 3 L before the stop: the car comes in empty.
  const car = { fuel_l: 30, fuel_capacity_l: 90 } as Car
  const next = (lapsCount: number) => ({ id: 2, startLap: 10, lapsCount })
  expect(nextStopFuel(DEFAULT_PLAN, car, next(10), 3, 0)).toBe(30)
  expect(nextStopFuel(DEFAULT_PLAN, car, next(40), 3, 0)).toBe(90)
  expect(nextStopFuel(setStint(DEFAULT_PLAN, 2, { fuel: 'FULL' }), car, next(10), 3, 0)).toBe(90)
  expect(nextStopFuel(DEFAULT_PLAN, null, next(10), 3, 0)).toBeNull()
})

test('next_stop_fuel_counts_fuel_burnt_before_the_stop', () => {
  // 60 L now, 10 laps at 3 L to go: 30 L left on arrival.
  const car = { fuel_l: 60, fuel_capacity_l: 90 } as Car
  const next = { id: 2, startLap: 60, lapsCount: 20 }
  expect(nextStopFuel(DEFAULT_PLAN, car, next, 3, 50)).toBe(30)
  expect(nextStopFuel(setStint(DEFAULT_PLAN, 2, { fuel: 'FULL' }), car, next, 3, 50)).toBe(60)
  expect(nextStopFuel(setStint(DEFAULT_PLAN, 2, { fuel: 75 }), car, next, 3, 50)).toBe(45)
})

test('class_comes_from_player_vehicle', () => {
  const base = stateAt(4500)
  const withClass = (cls: string, isPlayer: boolean): LiveState => ({
    ...base,
    averages: { ...base.averages, ve_per_lap: null },
    field: { ...base.field!, vehicles: base.field!.vehicles.map((v) => (v.is_player ? { ...v, class: cls, is_player: isPlayer } : v)) },
  })
  const gt3 = withClass('LMGT3', true)
  expect(playerClass(gt3)).toBe('LMGT3')
  const input = strategyInputs(gt3, DEMO_PLAN, team)!
  expect(input.carCategory).toBe('LMGT3')
  expect(input.isLMGT3).toBe(true)
  expect(input.isHypercar).toBe(false)

  const spectating = withClass('LMP2', false)
  expect(playerClass(spectating)).toBe('')
  const plan = { ...DEMO_PLAN, race: { ...DEMO_PLAN.race, ve_per_lap: 0 } }
  expect(strategyInputs(spectating, plan, team)!.carCategory).toBe('')
  expect(cautionInputs(spectating, plan, team)!.useVE).toBe(false)
})

const MANUAL = { ...DEFAULT_PLAN.race, duration_h: 24, tank_l: 90, fuel_per_lap: 3, ve_per_lap: 5, pit_time_s: 60, drive_min_s: 1800, drive_max_s: 9000 }
const manualPlan = { ...DEFAULT_PLAN, race: MANUAL }

function withGame(game: { tank?: number | null; fuel?: number | null; ve?: number | null; pit?: number | null; end?: number | null }): LiveState {
  const base = stateAt(4500)
  return {
    ...base,
    car: { ...base.car!, fuel_capacity_l: game.tank ?? null },
    env: { ...base.env!, expected_fuel_per_lap: game.fuel ?? null, expected_ve_per_lap: game.ve ?? null, pit_estimate: game.pit == null ? null : { penalties: 0, total: game.pit } },
    field: { ...base.field!, session: { ...base.field!.session, end_s: game.end ?? null } },
  }
}

test('game_values_replace_manual', () => {
  const r = raceSettings(withGame({ tank: 75, fuel: 2.9, ve: 8, pit: 42, end: 21600 }), manualPlan)
  expect(r.values).toEqual({ ...DEFAULT_PLAN.race, duration_h: 6, tank_l: 75, fuel_per_lap: 2.9, ve_per_lap: 8, pit_time_s: 42, drive_min_s: 1800, drive_max_s: 9000 })
  expect([...r.fromGame].sort()).toEqual(['duration_h', 'fuel_per_lap', 'pit_time_s', 'tank_l', 've_per_lap'])
})

test('zero_or_missing_game_values_fall_back_to_manual', () => {
  const none = raceSettings({ ...stateAt(4500), car: null, env: null, field: null }, manualPlan)
  expect(none.values).toEqual(MANUAL)
  expect(none.fromGame.size).toBe(0)
  const zeros = raceSettings(withGame({ tank: 0, fuel: 0, ve: 0, pit: 0, end: 0 }), manualPlan)
  expect(zeros.values).toEqual(MANUAL)
  expect(zeros.fromGame.size).toBe(0)
})

test('strategy_uses_game_settings', () => {
  const input = strategyInputs(withGame({ tank: 75, fuel: 2.9, ve: 8, pit: 42 }), manualPlan, team)!
  expect(input.tankCapacity).toBe(75)
  expect(input.fuelCons).toBe(2.9)
  expect(input.veCons).toBe(8)
  expect(input.strategyEstPitTime).toBe(42)
})

test('known_non_hybrid_class_ignores_manual_energy', () => {
  const base = stateAt(4500)
  const lmp2: LiveState = {
    ...base,
    averages: { ...base.averages, ve_per_lap: null },
    env: { ...base.env!, expected_ve_per_lap: null },
    field: { ...base.field!, vehicles: base.field!.vehicles.map((v) => (v.is_player ? { ...v, class: 'LMP2' } : v)) },
  }
  const plan = { ...DEMO_PLAN, race: { ...DEMO_PLAN.race, ve_per_lap: 8 } }
  expect(cautionInputs(lmp2, plan, team)!.useVE).toBe(false)
})

test('race_duration_from_game_only_in_race_sessions', () => {
  const practice = withGame({ end: 3600 })
  const inPractice = { ...practice, field: { ...practice.field!, session: { ...practice.field!.session, kind: 'practice' as const } } }
  expect(raceSettings(inPractice, manualPlan).values.duration_h).toBe(24)
  expect(raceSettings(inPractice, manualPlan).fromGame.has('duration_h')).toBe(false)
  const inRace = { ...practice, field: { ...practice.field!, session: { ...practice.field!.session, kind: 'race' as const } } }
  expect(raceSettings(inRace, manualPlan).values.duration_h).toBe(1)
})

test('caution_uses_the_next_stop_time_and_the_measured_pit_lane', () => {
  const s = stateAt(4500)
  const plan = parsePlan(s.strategy.plan)
  const next = calculateStrategy(strategyInputs(s, plan, team)!).stints.find((x) => x.isNext)!
  const lane = pitLaneLoss(s.laps, s.averages.lap_time)
  expect(lane).not.toBeNull()
  expect(next.stopS).toBeGreaterThan(0)
  expect(cautionInputs(s, plan, team)!.pitLoss).toBeCloseTo(pitLossSeconds(next.stopS!, lane), 6)
})

test('driver_palette_cycles_and_plan_color_wins', () => {
  const members = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7']
  const plan = { ...DEFAULT_PLAN, drivers: { m3: { color: '#123456' } } }
  const drivers = driveInputs(stateAt(4500), plan, { members }).drivers
  expect(drivers.map((d) => d.color)).toEqual(['#4f86ff', '#c98500', '#123456', '#d0427e', '#8f7bf0', '#7f9b3c', '#4f86ff'])
})
