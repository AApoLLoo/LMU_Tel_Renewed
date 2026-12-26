import { DEMO_MEMBERS, demoSnapshot } from '../live/demo'
import { createLiveStore } from '../live/store'
import type { PitStopTimes, Snapshot } from '../protocol'
import { DEFAULT_PLAN, parsePlan } from '../strategy/plan'
import { gainSeconds, propose, scenarioBase, simulate, type ScenarioBase } from './scenario'

const crew: PitStopTimes = {
  fuel_fill_lps: 4, fuel_insert_s: 0, fuel_remove_s: 0, fuel_concurrent: true, ve_fill_pct_s: null, ve_insert_s: null, ve_remove_s: null, ve_concurrent: true,
  four_tyres_s: 20, two_tyres_s: 10, tyres_concurrent: false, driver_change_s: 5, driver_concurrent: true,
}

/** 1 h of race, 100 s laps, 10 laps per tank (5 L each), a 20 s lane. */
const base = (over: Partial<ScenarioBase> = {}): ScenarioBase => ({
  live: false, lap: 0, stint: 0, ranLaps: 0, intoLapS: 0, remainingS: 3600, driver: 'a',
  lapTimeS: 100, tyreDegS: 0, tyreAge: 0, saveCostS: 0,
  tankL: 50, fuelPerLap: 5, fuelNowL: null, vePerLap: 0, veNowPct: null,
  laneS: 20, stopTimes: crew, stopEstS: 60,
  drivers: [{ user: 'a', color: '#111', drivenS: 0 }, { user: 'b', color: '#222', drivenS: 0 }],
  driveMinS: 0, driveMaxS: 0, tyresUsed: 0, tyresAvailable: null, nowMs: null, away: {}, ...over,
})
const plan = (stints = {}, savePct = 0) => ({ stints, savePct })

test('a_full_tank_ends_a_stint_and_a_stop_costs_lane_plus_work', () => {
  const r = simulate(base(), plan())
  expect(r.stints[0]).toMatchObject({ id: 0, driver: 'a', from: 0, to: 10, startS: 0, endS: 1000 })
  // 50 L at 4 L/s = 12.5 s, tyres after the rest = 20 s, lane 20 s.
  expect(r.stints[1]).toMatchObject({ id: 1, driver: 'b', from: 10, to: 20, tyres: 4 })
  expect(r.stints[1]!.stopS).toBeCloseTo(32.5)
  expect(r.stints[1]!.startS).toBeCloseTo(1052.5)
  expect(r.stops).toBe(3)
  // Out of time: 3600 s less three stops of 52.5 s, at 100 s a lap (the last fill is shorter).
  expect(r.laps).toBeGreaterThan(34)
  expect(r.laps).toBeLessThan(36)
  expect(r.stints.at(-1)!.endS).toBeGreaterThanOrEqual(3600)
})

test('planned_lengths_are_kept_within_the_tank', () => {
  const r = simulate(base(), plan({ 0: { laps: 6 }, 1: { laps: 99 } }))
  expect(r.stints[0]!.to).toBe(6)
  expect(r.stints[1]).toMatchObject({ from: 6, to: 16, maxLaps: 10 })
})

test('old_tyres_cost_time_and_new_ones_give_it_back', () => {
  const fresh = simulate(base({ tyreDegS: 0.5 }), plan())
  const kept = simulate(base({ tyreDegS: 0.5 }), plan({ 1: { tyres: '0' } }))
  // Stint 1 on tyres 10 laps old: 10 laps × 10 laps of age × 0.5 s, against 20 s of tyre work saved.
  expect(kept.stints[1]!.endS - fresh.stints[1]!.endS).toBeCloseTo(50 - 20)
  expect(kept.tyres).toBe(fresh.tyres - 4)
  expect(kept.laps).toBeLessThan(fresh.laps)
})

test('plans_are_compared_on_the_time_at_the_same_lap', () => {
  // Two stops of 32.5 s against two of 12.5 s, both reaching lap 30 before the time runs out in the third.
  const b = base({ remainingS: 3130 })
  const fresh = simulate(b, plan())
  const kept = simulate(b, plan({ 1: { tyres: '0' }, 2: { tyres: '0' } }))
  expect(gainSeconds(kept, fresh)).toBeCloseTo(40)
  expect(gainSeconds(fresh, kept)).toBeCloseTo(-40)
  expect(gainSeconds(fresh, fresh)).toBe(0)
})

test('driving_time_and_alerts', () => {
  const r = simulate(base({ driveMaxS: 1500, driveMinS: 1700, tyresAvailable: 8 }), plan())
  expect(r.wheel.a).toBeGreaterThan(1500)
  expect(r.wheel.a! + r.wheel.b!).toBeLessThan(3600)
  expect(r.alerts.map((a) => a.kind)).toEqual(expect.arrayContaining(['over_max', 'under_min', 'tyres']))
  expect(simulate(base(), plan()).alerts).toEqual([])
})

/** Started at midnight UTC: stints from 0:00, 0:17:32, 0:35:05 and 0:52:37. */
const midnight = Date.UTC(2026, 11, 26)
const absent = (r: ReturnType<typeof simulate>) => r.stints.filter((s) => s.away).map((s) => s.id)

test('those_who_are_away_are_skipped_in_turn', () => {
  const drivers = ['a', 'b', 'c'].map((user) => ({ user, color: '#111', drivenS: 0 }))
  const b = base({ drivers, nowMs: midnight, away: { b: [[20, 40]], c: [[50, 55]] } })
  const r = simulate(b, plan())
  expect(r.stints.map((s) => s.driver)).toEqual(['a', 'c', 'a', 'b'])
  expect(absent(r)).toEqual([])
  expect(simulate({ ...b, nowMs: null }, plan()).stints.map((s) => s.driver), 'the start is unknown').toEqual(['a', 'b', 'c', 'a'])
  // Nobody can: the turn goes on, and it is said.
  const nobody = simulate(base({ nowMs: midnight, away: { a: [[36, 50]], b: [[36, 50]] } }), plan())
  expect(nobody.stints.map((s) => s.driver)).toEqual(['a', 'b', 'a', 'b'])
  expect(nobody.alerts).toEqual([{ kind: 'away', user: 'a', stint: 2 }])
  // The last stint is planned until 1:09, but the flag falls at 1:00.
  expect(absent(simulate(base({ nowMs: midnight, away: { b: [[62, 90]] } }), plan({ 3: { driver: 'b', laps: 10 } })))).toEqual([])
})

test('a_plan_that_spares_the_absent_is_proposed_first', () => {
  const b = base({ nowMs: midnight, away: { b: [[20, 40]] } })
  const chosen = plan({ 1: { driver: 'b', tyres: '2' } })
  expect(simulate(b, chosen).alerts).toEqual([{ kind: 'away', user: 'b', stint: 1 }])
  const [first] = propose(b, chosen)
  expect(first).toMatchObject({ name: 'Selon les disponibilités', stints: { 1: { tyres: '2' } } })
  expect(absent(simulate(b, first!))).toEqual([])
  expect(propose(b, chosen).every((p) => absent(simulate(b, p)).length <= 1)).toBe(true)
  expect(propose(b, plan()).map((p) => p.name)).not.toContain('Selon les disponibilités')
  // Without new tyres, the third stint would start 20 s earlier, before its driver is back.
  const turns = plan({ 1: { driver: 'b' }, 2: { driver: 'a' }, 3: { driver: 'b' } })
  const offered = (away: ScenarioBase['away']) => propose(base({ tyreDegS: 0, nowMs: midnight, away }), turns).some((p) => /Pneus/.test(p.name))
  expect([offered({}), offered({ a: [[33, 34]] })]).toEqual([true, false])
})

test('a_running_race_starts_from_the_car', () => {
  const r = simulate(base({ live: true, lap: 34, stint: 3, ranLaps: 4, intoLapS: 40, remainingS: 1000, driver: 'b', fuelNowL: 31, tyreAge: 4, stopTimes: null }), plan({ 3: { laps: 8, driver: 'a' } }))
  // 31 L → 6 laps left, the plan asks for 4 more; whoever is in the car is in the car.
  expect(r.stints[0]).toMatchObject({ id: 3, driver: 'b', from: 30, to: 38, maxLaps: 10 })
  expect(r.stints[0]!.endS).toBeCloseTo(360)
  expect(r.stints[1]!.startS).toBeCloseTo(360 + 20 + 60) // no crew times: the estimate
  expect(r.stints[1]!.driver).toBe('a')
})

test('energy_limits_the_stint_and_sets_the_fuel', () => {
  const r = simulate(base({ vePerLap: 20, stopTimes: { ...crew, ve_fill_pct_s: 5 } }), plan())
  expect(r.stints[0]!.to).toBe(5)
  expect(r.stints[1]!.stopS).toBeCloseTo(40) // 100 % at 5 %/s = 20 s, then the tyres
})

test('a_race_with_nothing_to_run_has_no_stint', () => {
  expect(simulate(base({ remainingS: 0 }), plan())).toMatchObject({ stints: [], laps: 0, stops: 0 })
  expect(simulate(base({ lapTimeS: 0 }), plan()).stints).toEqual([])
})

test('saving_one_stop_is_proposed_with_the_least_effort', () => {
  // 31 laps to run on 10-lap tanks: the fourth stop is for a lap or two.
  const b = base({ remainingS: 3260, saveCostS: 0.05 })
  const ref = simulate(b, plan())
  const save = propose(b, plan()).find((p) => p.savePct > 0)!
  const got = simulate(b, save)
  expect(got.stops).toBe(ref.stops - 1)
  expect(got.laps).toBeGreaterThan(ref.laps)
  expect(simulate(b, { ...save, savePct: save.savePct - 0.5 }).stops).toBe(ref.stops)
})

test('variants_that_bring_nothing_are_not_proposed', () => {
  // Tyres that fall off fast: keeping them two stints loses time; the crew changes driver while refuelling, so doubles gain nothing.
  const names = propose(base({ tyreDegS: 2 }), plan()).map((p) => p.name)
  expect(names).not.toContain('Doubles relais')
  expect(names.some((n) => /Pneus/.test(n))).toBe(false)
  // Tyres that last: keeping them saves the work.
  expect(propose(base({ tyreDegS: 0 }), plan()).some((p) => /Pneus/.test(p.name))).toBe(true)
})

const team = { members: DEMO_MEMBERS.map((m) => m.username) }
function stateAt(t: number, over: Partial<Snapshot> = {}) {
  const store = createLiveStore()
  store.apply({ t: 'snapshot', ...demoSnapshot(t), ...over }, 0)
  return store.getState()
}

test('base_from_the_settings_before_any_data', () => {
  const b = scenarioBase(createLiveStore().getState(), parsePlan({ race: { duration_h: 6, lap_time_s: 95, lane_s: 33, tyre_deg_s: 0.1 } }), team)
  expect(b).toMatchObject({ live: false, lap: 0, stint: 0, remainingS: 21600, lapTimeS: 95, laneS: 33, tyreDegS: 0.1, fuelPerLap: 3, stopEstS: 60 })
  expect(simulate(b, plan()).stints.length).toBeGreaterThan(3)
})

test('base_from_the_race_being_run', () => {
  const s = stateAt(4500)
  const b = scenarioBase(s, parsePlan(s.strategy.plan), team)
  expect(b).toMatchObject({ live: true, stint: 3, driver: s.activeDriver })
  expect(b.remainingS).toBeCloseTo(21600 - 4500)
  expect(b.nowMs).toBeGreaterThan(Date.now() - 1000)
  expect(b.fuelPerLap).toBeCloseTo(s.averages.fuel_per_lap!)
  expect(b.ranLaps).toBe(b.lap - (s.stints[3]!.first_lap - 1))
  // Measured on the demo's own laps: it loses 0.08 s per lap of tyre age.
  expect(b.tyreDegS).toBeGreaterThan(0.02)
  expect(b.tyreDegS).toBeLessThan(0.15)
})

const measured = { track: 'Spa', vehicle: 'NMFS #59', laps: 23, lap_time_s: 138.2, tyre_deg_s: 0.07, fuel_per_lap: 2.6, ve_per_lap: 4.2 }

test('measured_feeds_scenarios_without_a_car', () => {
  const at = (over: object) => scenarioBase(createLiveStore().getState(), parsePlan({ race: { duration_h: 6, lap_time_s: 95, tyre_deg_s: 0.2 }, measured: { ...measured, ...over } }), team)
  expect(at({})).toMatchObject({ live: false, remainingS: 21600, lapTimeS: 138.2, tyreDegS: 0.07, fuelPerLap: 2.6, vePerLap: 4.2 })
  // Nothing measured of the tyres: the setting stays.
  expect(at({ tyre_deg_s: null })).toMatchObject({ lapTimeS: 138.2, tyreDegS: 0.2 })
})

test('measured_comes_before_the_practice_being_driven_unless_on_another_track', () => {
  const s = stateAt(4500)
  s.field!.session.kind = 'practice'
  const on = (track: string) => scenarioBase(s, parsePlan({ measured: { ...measured, track } }), team, 0)
  expect(on(s.field!.session.track)).toMatchObject({ lapTimeS: 138.2, tyreDegS: 0.07, fuelPerLap: 2.6, vePerLap: 4.2 })
  expect(on('Spa')).toEqual(scenarioBase(s, DEFAULT_PLAN, team, 0))
  // Tyres not measured by those runs: the setting, not the laps being driven.
  const unknown = scenarioBase(s, parsePlan({ race: { tyre_deg_s: 0.31 }, measured: { ...measured, track: s.field!.session.track, tyre_deg_s: null } }), team)
  expect(unknown.tyreDegS).toBe(0.31)
})

test('race_in_progress_ignores_measured', () => {
  const s = stateAt(4500)
  const plan = parsePlan(s.strategy.plan)
  expect(scenarioBase(s, { ...plan, measured: { ...measured, track: s.field!.session.track } }, team, 0)).toEqual(scenarioBase(s, plan, team, 0))
})

test('practice_before_the_race_prepares_the_race_with_measured_figures', () => {
  const s = stateAt(4500)
  s.field!.session.kind = 'practice'
  const b = scenarioBase(s, DEFAULT_PLAN, team)
  expect(b).toMatchObject({ live: false, lap: 0, stint: 0, remainingS: 24 * 3600, fuelNowL: null })
  expect(b.fuelPerLap).toBeCloseTo(s.averages.fuel_per_lap!)
})
