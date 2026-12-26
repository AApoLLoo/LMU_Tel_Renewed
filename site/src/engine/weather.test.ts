import { demoSnapshot } from '../live/demo'
import { createLiveStore } from '../live/store'
import type { ForecastNode, Snapshot } from '../protocol'
import { parsePlan } from '../strategy/plan'
import { simulate, type ScenarioBase } from './scenario'
import { raceRain, rainPeriods, wetPlan } from './weather'

const nodes = (chances: (number | null)[]): ForecastNode[] =>
  chances.map((rain_chance, k) => ({ start_fraction: k / (chances.length - 1), sky: null, temp_c: null, rain_chance, humidity: null, wind_kmh: null, wind_direction: null }))

test('rain_periods_join_the_nodes_where_rain_is_likely', () => {
  // Five nodes over 4 h, from the start to the flag: an hour each, the last one is the flag.
  expect(rainPeriods(nodes([0, 60, 80, 10, 90]), 4 * 3600, 0)).toEqual([{ fromS: 3600, toS: 3 * 3600, chance: 0.8 }])
  expect(rainPeriods(nodes([0, 60, 80, 10, 90]), 4 * 3600, 5400), 'counted from now').toEqual([{ fromS: -1800, toS: 5400, chance: 0.8 }])
  expect(rainPeriods(nodes([0, 60, 0, 0, 0]), 4 * 3600, 7300), 'over').toEqual([])
  expect(rainPeriods(nodes([0, null, 20, 49, 0]), 4 * 3600, 0)).toEqual([])
  expect(rainPeriods([], 4 * 3600, 0)).toEqual([])
  expect(rainPeriods(nodes([90, 90]), 0, 0), 'no length yet').toEqual([])
})

/** 1 h of race, 100 s laps, 10 laps per tank, stops of 100 s: stints from laps 0, 10, 20 and 30. */
const base = (over: Partial<ScenarioBase> = {}): ScenarioBase => ({
  live: false, lap: 0, stint: 0, ranLaps: 0, intoLapS: 0, remainingS: 3600, driver: 'a',
  lapTimeS: 100, tyreDegS: 0, tyreAge: 0, saveCostS: 0, tankL: 50, fuelPerLap: 5, fuelNowL: null, vePerLap: 0, veNowPct: null,
  laneS: 40, stopTimes: null, stopEstS: 60,
  drivers: [{ user: 'a', color: '#111', drivenS: 0 }, { user: 'b', color: '#222', drivenS: 0 }],
  driveMinS: 0, driveMaxS: 0, tyresUsed: 0, tyresAvailable: null, nowMs: null, away: {}, ...over,
})
const rain = (fromS: number, toS: number) => [{ fromS, toS, chance: 0.7 }]
const laid = (b: ScenarioBase, stints: Parameters<typeof wetPlan>[1]['stints'], periods: ReturnType<typeof rain>, onWets = false) => {
  const w = wetPlan(b, { stints, savePct: 0 }, periods, onWets)
  return { ...w, runs: simulate(b, { stints: w.stints, savePct: 0 }).stints.map((s) => [s.driver, s.from, s.to, s.wet]) }
}

test('the_stint_is_cut_where_the_tyres_change', () => {
  // Rain from 0:08:20, in the middle of the first stint, to 0:28:20, during the stop at lap 15.
  const w = laid(base(), {}, rain(500, 1700))
  expect(w.switches).toEqual([{ lap: 5, atS: 500, wet: true }, { lap: 15, atS: 1600, wet: false }])
  expect(w.runs.slice(0, 4)).toEqual([['a', 0, 5, false], ['a', 5, 15, true], ['b', 15, 25, false], ['a', 25, 33, false]])
  expect(w.stints[1]).toMatchObject({ driver: 'a', tyres: '4', wet: true })
})

test('a_stop_already_planned_nearby_does_the_change', () => {
  // The planned stops are at laps 10 and 20: rain at lap 9, dry again just after the second one.
  const w = laid(base(), { 1: { driver: 'b', tyres: '0' } }, rain(850, 2300))
  expect(w.runs.slice(0, 3)).toEqual([['a', 0, 10, false], ['b', 10, 20, true], ['a', 20, 30, false]])
  expect(w.switches.map((s) => s.lap)).toEqual([10, 20])
  expect(w.stints[1]).toMatchObject({ driver: 'b', tyres: '4', wet: true })
})

test('what_is_planned_after_the_cut_moves_along', () => {
  const w = wetPlan(base(), { stints: { 1: { driver: 'b', laps: 8 }, 2: { driver: 'a' } }, savePct: 0 }, rain(500, 9999), false)
  expect(w.stints).toMatchObject({ 0: { laps: 5 }, 1: { driver: 'a', wet: true }, 2: { driver: 'b', laps: 8, wet: true }, 3: { driver: 'a', wet: true } })
  expect(w.switches).toHaveLength(1)
})

test('a_race_already_wet_starts_from_the_tyres_on_the_car', () => {
  const b = base({ live: true, lap: 14, stint: 1, ranLaps: 4, driver: 'b', fuelNowL: 30, remainingS: 2000 })
  const drying = laid(b, {}, rain(-100, 300), true)
  expect(drying.switches).toEqual([{ lap: 17, atS: 300, wet: false }])
  expect(drying.stints[1], 'the stint being run keeps its tyres').toEqual({ laps: 7 })
  expect(laid(b, {}, rain(-100, 300), false).switches[0]).toEqual({ lap: 15, atS: 100, wet: true })
  expect(laid(b, {}, [], true).switches, 'on wets, and no rain ahead').toEqual([{ lap: 15, atS: 100, wet: false }])
  expect(laid(b, {}, [], false).switches).toEqual([])
})

test('the_rain_of_the_race_being_run_or_prepared', () => {
  const plan = parsePlan({ race: { duration_h: 4 } })
  const at = (over: (s: Snapshot) => void) => {
    const store = createLiveStore()
    const snap = { ...structuredClone(demoSnapshot(4500)) } as Snapshot
    snap.env!.forecast = { race: nodes([80, 0, 60, 10, 90]), practice: [], qualify: [] }
    over(snap)
    store.apply({ t: 'snapshot', ...snap }, 0)
    return raceRain(store.getState(), plan)
  }
  // The demo is a race of 6 h, 1 h 15 in: the first quarter lasts 15 minutes more.
  expect(at(() => {})).toEqual({ periods: [{ fromS: -4500, toS: 900, chance: 0.8 }, { fromS: 6300, toS: 11700, chance: 0.6 }], onWets: false, highest: 0.8 })
  expect(at((s) => { s.car!.tyres.compound = ['Wet', 'Wet', 'Wet', 'Wet'] })!.onWets).toBe(true)
  // In practice before it: the length of the settings, from the start, on the tyres the start needs.
  expect(at((s) => { s.field!.session.kind = 'practice' })).toEqual({ periods: [{ fromS: 0, toS: 3600, chance: 0.8 }, { fromS: 7200, toS: 10800, chance: 0.6 }], onWets: true, highest: 0.8 })
  expect(at((s) => { s.env!.forecast = null })).toBeNull()
})
