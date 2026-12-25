import type { LapRecord, Run } from '../protocol'
import { compareRuns, measuredFrom, splitRuns, type RunStats } from './runs'

const lap = (n: number, over: Partial<LapRecord> = {}): LapRecord => ({
  session_id: 's', lap: n, driver: 'max', lap_time: 100, fuel_used: 3, ve_used: 0.04, invalidated: false, pit_lap: false,
  sectors_s: [null, null, null], tyre_wear: [1 - n * 0.01, 1 - n * 0.01, 1 - n * 0.02, 1 - n * 0.02], stationary_s: null, ...over,
})
const run = (first_lap: number, over: Partial<Run> = {}): Run => ({
  session_id: 's', first_lap, vehicle: 'NMFS #59', class: 'GT3', compound: 'Medium', fuel_l: 50, wetness: 0, setup: [], left_s: null, name: '', note: '', test_id: null, ...over,
})
/** Laps `from` to `to`, the first one leaving the pits. */
const laps = (from: number, to: number, time: (n: number) => number = () => 100) =>
  Array.from({ length: to - from + 1 }, (_, i) => lap(from + i, { lap_time: time(from + i), pit_lap: i === 0 }))
const one = (list: RunStats[]) => { expect(list).toHaveLength(1); return list[0]! }

describe('splitRuns', () => {
  it('splits_on_run_started', () => {
    // The very first out lap is lap 0, never recorded. Lap 5 goes through the pit lane without a stop.
    const list = splitRuns([lap(1), lap(2), lap(3, { pit_lap: true }), ...laps(4, 7), lap(8, { pit_lap: true }), lap(9)], [run(0), run(4, { compound: 'Soft' })])
    expect(list.map((r) => [r.firstLap, r.lastLap, r.run?.compound])).toEqual([[0, 3, 'Medium'], [4, 9, 'Soft']])
    expect(list.map((r) => r.clean)).toEqual([2, 4])
    // The lap that leaves the pits is not one of the run's; the one that comes back is.
    expect(list.map((r) => r.done)).toEqual([3, 5])
    expect(list[0]!.session).toBe('s')
  })

  it('splits_old_sessions_on_pit_laps', () => {
    const old = [lap(1), lap(2, { pit_lap: true }), lap(3, { pit_lap: true }), lap(4), lap(5), lap(6, { pit_lap: true }), lap(7)]
    expect(splitRuns(old, []).map((r) => [r.firstLap, r.lastLap])).toEqual([[1, 2], [3, 6], [7, 7]])
    // A note on one of them is not the start of a recorded run.
    const noted = splitRuns(old, [run(3, { vehicle: '', name: 'Base' })])
    expect(noted.map((r) => [r.firstLap, r.run?.name])).toEqual([[1, undefined], [3, 'Base'], [7, undefined]])
    // The app was updated during the session: both rules, each on its part.
    expect(splitRuns(old, [run(7)]).map((r) => r.firstLap)).toEqual([1, 3, 7])
  })

  it('escape_to_garage_starts_a_new_run', () => {
    // Back to the garage during lap 3, which leaves it again: lap 3 belongs to the new run.
    expect(splitRuns([lap(1), lap(2), ...laps(3, 5)], [run(0), run(3)]).map((r) => [r.firstLap, r.lastLap])).toEqual([[0, 2], [3, 5]])
  })

  it('shows_the_run_in_progress_and_no_other_empty_one', () => {
    const list = splitRuns([lap(1), lap(2)], [run(0), run(3), run(4)])
    expect(list.map((r) => [r.firstLap, r.lastLap, r.clean])).toEqual([[0, 2, 2], [4, null, 0]])
    expect(list[1]).toMatchObject({ bestS: null, medianS: null, spreadS: null, fuelPerLap: null, wearPctPerLap: null, degS: null, bestLap: null })
  })

  it('slow_and_deleted_laps_do_not_count', () => {
    const times = [130, 100, 101, 99.5, 108, 100.5]
    const list = [...times.map((lap_time, i) => lap(i + 1, { lap_time, pit_lap: i === 0 })), lap(7, { lap_time: null, invalidated: true, fuel_used: 3.6 }), lap(8, { lap_time: 90, invalidated: true })]
    const r = one(splitRuns(list, [run(1)]))
    expect([r.clean, r.bestS, r.bestLap, r.medianS, r.spreadS]).toEqual([4, 99.5, 4, 100.25, 0.5])
    // They still burnt fuel and energy.
    expect(r.fuelPerLap).toBeCloseTo((3 * 6 + 3.6) / 7, 6)
    expect(r.vePerLap).toBeCloseTo(4, 6)
    // The tyre that wears most decides.
    expect(r.wearPctPerLap).toBeCloseTo(2, 6)
  })

  it('the_start_of_a_race_is_not_a_clean_lap', () => {
    expect(one(splitRuns([lap(1, { lap_time: 104 }), lap(2), lap(3)], [run(1)])).clean).toBe(2)
  })

  it('measures_how_much_each_lap_loses', () => {
    expect(one(splitRuns(laps(1, 9, (n) => 100 + 0.2 * n), [run(1)])).degS).toBeCloseTo(0.2, 6)
    expect(one(splitRuns(laps(1, 4), [run(1)])).degS).toBeNull()
  })
})

describe('compareRuns', () => {
  const stats = (over: Partial<RunStats> = {}): RunStats => ({
    session: 's', firstLap: 0, lastLap: 8, run: run(0), done: 8, clean: 8, bestS: 99.8, bestLap: 3, medianS: 100, spreadS: 0.15,
    fuelPerLap: 3, vePerLap: null, wearPctPerLap: null, degS: null, age: 4, ...over,
  })

  it('clear_gap_names_the_faster_run', () => {
    expect(compareRuns(stats(), stats({ medianS: 99.6 }))).toEqual({ deltaS: expect.closeTo(-0.4, 6), verdict: 'b', warnings: [] })
    expect(compareRuns(stats(), stats({ medianS: 100.4 })).verdict).toBe('a')
  })

  it('small_gap_is_inconclusive', () => {
    expect(compareRuns(stats(), stats({ medianS: 99.88 }))).toMatchObject({ verdict: 'inconclusive', warnings: [] })
    // Laps this uneven hide a gap of 0.4 s, on either side.
    expect(compareRuns(stats({ spreadS: 0.5 }), stats({ medianS: 99.6 })).verdict).toBe('inconclusive')
    expect(compareRuns(stats(), stats({ medianS: 99.6, spreadS: 0.5 })).verdict).toBe('inconclusive')
    // Even perfectly even laps do not make a hundredth mean something.
    expect(compareRuns(stats({ spreadS: 0 }), stats({ medianS: 99.95, spreadS: 0 })).verdict).toBe('inconclusive')
  })

  it('four_laps_are_not_enough', () => {
    expect(compareRuns(stats(), stats({ medianS: 98, clean: 4 }))).toMatchObject({ verdict: 'inconclusive', warnings: ['few_laps'] })
    expect(compareRuns(stats({ clean: 0, medianS: null, spreadS: null }), stats())).toEqual({ deltaS: null, verdict: 'inconclusive', warnings: ['few_laps'] })
    expect(compareRuns(stats({ clean: 5 }), stats({ medianS: 98, clean: 5 })).verdict).toBe('b')
  })

  it('warns_when_fuel_differs', () => {
    const at = (fuel_l: number | null) => stats({ medianS: 99.6, run: run(0, { fuel_l }) })
    expect(compareRuns(stats(), at(39)).warnings).toEqual(['fuel'])
    expect(compareRuns(stats(), at(61))).toMatchObject({ verdict: 'b', warnings: ['fuel'] })
    expect(compareRuns(stats(), at(40)).warnings).toEqual([])
    expect(compareRuns(stats(), at(null)).warnings).toEqual([])
  })

  it('warns_when_track_was_wet', () => {
    const at = (wetness: number | null) => stats({ medianS: 99.6, run: run(0, { wetness }) })
    expect(compareRuns(stats(), at(0.06)).warnings).toEqual(['wet'])
    expect(compareRuns(stats(), at(0.05)).warnings).toEqual([])
  })

  it('other_car_is_inconclusive', () => {
    expect(compareRuns(stats(), stats({ medianS: 95, run: run(0, { vehicle: 'AF Corse #51' }) }))).toMatchObject({ verdict: 'inconclusive', warnings: ['car'] })
    // An old session does not say its car: nothing to compare, nothing to warn about.
    expect(compareRuns(stats(), stats({ medianS: 99.6, run: null }))).toMatchObject({ verdict: 'b', warnings: [] })
    expect(compareRuns(stats(), stats({ medianS: 99.6, run: run(0, { vehicle: '', fuel_l: null, wetness: null }) }))).toMatchObject({ verdict: 'b', warnings: [] })
  })
})

describe('measuredFrom', () => {
  /** `n` laps after the out lap, losing 0.1 s each on tyres new when it leaves. */
  const wearing = (from: number, n: number, base = 100) => laps(from, from + n, (l) => base + (l - from) * 0.1)

  it('gives_the_pace_on_new_tyres_and_what_a_lap_costs', () => {
    const m = measuredFrom(splitRuns(wearing(1, 8), [run(1)]), 'Spa')!
    expect(m).toMatchObject({ track: 'Spa', vehicle: 'NMFS #59', laps: 8, fuel_per_lap: 3 })
    expect(m.lap_time_s).toBeCloseTo(100)
    expect(m.tyre_deg_s).toBeCloseTo(0.1)
    expect(m.ve_per_lap).toBeCloseTo(4)
  })

  it('a_long_run_weighs_more_than_a_short_one', () => {
    // Whichever of the two is the faster.
    for (const short of [104, 96]) {
      const m = measuredFrom(splitRuns([...wearing(1, 3, short), ...wearing(5, 9)], [run(1), run(5)]), 'Spa')!
      expect(m.laps).toBe(12)
      expect(m.lap_time_s).toBeCloseTo(100)
    }
  })

  it('measured_needs_five_clean_laps', () => {
    expect(measuredFrom(splitRuns(wearing(1, 4), [run(1)]), 'Spa')).toBeNull()
    expect(measuredFrom(splitRuns(wearing(1, 5), [run(1)]), 'Spa')?.laps).toBe(5)
    expect(measuredFrom([], 'Spa')).toBeNull()
  })

  it('says_nothing_of_two_cars_two_tracks_or_an_unknown_consumption', () => {
    const list = (second: Partial<Run>) => measuredFrom(splitRuns([...wearing(1, 6), ...wearing(8, 6)], [run(1), run(8, second)]), 'Spa')
    expect(list({})).not.toBeNull()
    expect(list({ vehicle: 'Autre #7' })).toBeNull()
    expect(list({ wetness: 0.4 })).toBeNull()
    expect(measuredFrom(splitRuns(wearing(1, 6).map((l) => ({ ...l, fuel_used: null })), [run(1)]), 'Spa')).toBeNull()
  })

  it('without_a_measured_wear_it_says_so', () => {
    // Three and three: enough laps, too few in a row to see the tyres wear.
    const m = measuredFrom(splitRuns([...laps(1, 4), ...laps(5, 8)].map((l) => ({ ...l, ve_used: null })), [run(1), run(5)]), 'Spa')!
    expect(m).toMatchObject({ laps: 6, tyre_deg_s: null, ve_per_lap: 0, lap_time_s: 100 })
    // Laps that get faster are no wear: the tyres never give time back in a race.
    expect(measuredFrom(splitRuns(laps(1, 8, (n) => 100 - n * 0.1), [run(1)]), 'Spa')!.tyre_deg_s).toBe(0)
  })
})
