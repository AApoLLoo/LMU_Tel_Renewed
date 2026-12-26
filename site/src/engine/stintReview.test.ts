import { demoSnapshot, DEMO_MEMBERS } from '../live/demo'
import { createLiveStore } from '../live/store'
import type { LapRecord } from '../protocol'
import { DEFAULT_PLAN, freezeStint, parsePlan } from '../strategy/plan'
import { strategyInputs } from './inputs'
import { calculateStrategy } from './strategyEngine'
import { frozenNow, reviewStints } from './stintReview'

const team = { members: DEMO_MEMBERS.map((m) => m.username) }

function demoAt(t: number) {
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(t) }, 0)
  const state = store.getState()
  const plan = parsePlan(state.strategy.plan)
  const input = strategyInputs(state, plan, team)!
  return { state, plan, input, data: calculateStrategy(input) }
}

test('frozen_now_takes_laps_done_plus_laps_left', () => {
  const { state, input, data } = demoAt(4500)
  const current = data.stints.find((s) => s.isCurrent)!
  const run = state.stints[current.id]!
  const f = frozenNow({ plan: DEFAULT_PLAN, session: 'S1', data, lapKnown: true })!
  expect(f.index).toBe(current.id)
  expect(f.stint.driver).toBe(current.driverId)
  expect(f.stint.laps).toBe(input.currentLap - (run.first_lap - 1) + current.lapsCount)
  expect(f.stint.lapTime).toBe(data.activeLapTime)
  expect(f.stint.fuelPerLap).toBe(data.targetFuelCons)
  // Already frozen for this session: nothing to write; a new session freezes again.
  const plan = freezeStint(DEFAULT_PLAN, 'S1', f.index, f.stint)
  expect(frozenNow({ plan, session: 'S1', data, lapKnown: true })).toBeNull()
  expect(frozenNow({ plan, session: 'S2', data, lapKnown: true })).not.toBeNull()
  // No lap timed yet: the plan's pace is a guess, wait.
  expect(frozenNow({ plan: DEFAULT_PLAN, session: 'S1', data, lapKnown: false })).toBeNull()
})

const lap = (n: number, over: Partial<LapRecord> = {}): LapRecord => ({
  session_id: 'S1', lap: n, driver: 'max', lap_time: 101, fuel_used: 3, ve_used: 0.07, invalidated: false, pit_lap: false,
  sectors_s: [null, null, null], tyre_wear: [1 - n * 0.01, 1 - n * 0.01, 1 - n * 0.02, 1 - n * 0.02], stationary_s: null, ...over,
})

test('review_compares_each_stint_to_its_frozen_plan', () => {
  const laps = [lap(1), lap(2, { lap_time: 102, invalidated: true }), lap(3, { lap_time: 103 }), lap(4, { lap_time: 130, pit_lap: true, stationary_s: 30, fuel_used: -60, tyre_wear: [1, 1, 1, 1] }), lap(5, { driver: 'lea' })]
  const runs = [{ driver: 'max', first_lap: 1, last_lap: 4, laps: 4 }, { driver: 'lea', first_lap: 5, last_lap: 5, laps: 1 }]
  const plan = freezeStint(DEFAULT_PLAN, 'S1', 0, { driver: 'max', laps: 5, lapTime: 100, fuelPerLap: 2.9, vePerLap: 7, stopS: 25 })
  const [first, second] = reviewStints({ runs, laps, plan, session: 'S1', currentIndex: 1 })
  // Valid laps away from the pits: 101 and 103.
  expect(first).toMatchObject({ index: 0, running: false, driver: 'max', laps: 4, paceS: 102, bestS: 101, stopS: 30, invalid: 1 })
  expect(first!.fuelPerLap).toBeCloseTo(3)
  expect(first!.vePerLap).toBeCloseTo(7)
  expect(first!.wearPctPerLap).toBeCloseTo(1.5)
  // 2 s a lap over 4 laps, and 5 s longer at the stop.
  expect(first!.balanceS).toBeCloseTo(13)
  expect(first!.lapLines.map((l) => l.deltaS)).toEqual([1, 2, 3, 30])
  // The stint being driven has no stop yet, and no frozen plan here.
  expect(second).toMatchObject({ index: 1, running: true, plan: null, stopS: null, balanceS: null })
})

test('a_stop_past_the_line_still_ends_the_stint_before', () => {
  const laps = [lap(1), lap(2), lap(3, { pit_lap: true }), lap(4, { pit_lap: true, stationary_s: 52.6 }), lap(5)]
  const runs = [{ driver: 'max', first_lap: 1, last_lap: 3, laps: 3 }, { driver: 'max', first_lap: 4, last_lap: 5, laps: 2 }]
  const stops = (all: typeof laps) => reviewStints({ runs, laps: all, plan: DEFAULT_PLAN, session: 'S1', currentIndex: 1 }).map((r) => r.stopS)
  expect(stops(laps)).toEqual([52.6, null])
  // The stint is not over until the next lap.
  expect(stops([...laps.slice(0, 4), lap(5, { pit_lap: true, stationary_s: 40 })])).toEqual([52.6, null])
})

test('review_ignores_a_plan_frozen_in_another_session', () => {
  const plan = freezeStint(DEFAULT_PLAN, 'OLD', 0, { driver: 'max', laps: 5, lapTime: 100, fuelPerLap: 2.9, vePerLap: 0, stopS: null })
  const [only] = reviewStints({ runs: [{ driver: 'max', first_lap: 1, last_lap: 2, laps: 2 }], laps: [lap(1), lap(2)], plan, session: 'S1', currentIndex: 0 })
  expect(only!.plan).toBeNull()
  expect(only!.balanceS).toBeNull()
})
