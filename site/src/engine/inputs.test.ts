import type { Car, Env, Snapshot } from '../protocol'
import { DEMO_MEMBERS, DEMO_PLAN, demoSnapshot } from '../live/demo'
import { createLiveStore, type LiveState } from '../live/store'
import { DEFAULT_PLAN, setStint } from '../strategy/plan'
import { cautionInputs, driveInputs, fuelToAdd, nextStopFuel, pitTimeSeconds, rainInputs, strategyInputs, vePercent } from './inputs'
import { calculateStrategy } from './strategyEngine'

const team = { carCategory: 'Hypercar', members: DEMO_MEMBERS.map((m) => m.username) }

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

test('averages_come_from_server', () => {
  const s = { ...stateAt(4500), averages: { fuel_per_lap: 2.75, ve_per_lap: 0.06, lap_time: 99.5, laps_used: 5 } }
  const input = strategyInputs(s, DEMO_PLAN, team)!
  expect(input.fuelAvgCons).toBe(2.75)
  expect(input.veAvgCons).toBeCloseTo(6)
  expect(input.avgLapTimeSeconds).toBe(99.5)
  expect(input.strategyEstPitTime).toBe(62)
  expect(input.activeDriver).toBe('demo-martin')
  expect(input.drivers.map((d) => d.color)).toEqual(['#3b82f6', '#ec4899', '#22c55e'])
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
  const car = { fuel_l: 30, fuel_capacity_l: 90 } as Car
  expect(nextStopFuel(DEFAULT_PLAN, car, { id: 2, lapsCount: 10 }, 3)).toBe(30)
  expect(nextStopFuel(DEFAULT_PLAN, car, { id: 2, lapsCount: 40 }, 3)).toBe(60)
  expect(nextStopFuel(setStint(DEFAULT_PLAN, 2, { fuel: 'FULL' }), car, { id: 2, lapsCount: 10 }, 3)).toBe(60)
  expect(nextStopFuel(DEFAULT_PLAN, null, { id: 2, lapsCount: 10 }, 3)).toBeNull()
})
