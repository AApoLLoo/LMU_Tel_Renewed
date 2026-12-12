import type { LapRecord } from '../protocol'
import { clockAtLap, stintBounds } from './stintTimes'

const lap = (n: number, t: number | null): LapRecord => ({
  session_id: 's', lap: n, driver: 'a', lap_time: t, fuel_used: null, ve_used: null, invalidated: false, pit_lap: false,
  sectors_s: [null, null, null], tyre_wear: [null, null, null, null], stationary_s: null,
})
const NOW = 10_000_000
const run = Array.from({ length: 10 }, (_, i) => lap(i + 1, 100))

test('past_change_counts_back_the_recorded_laps', () => {
  // On lap 11, 30 s in: the end of lap 5 was laps 6–10 (500 s) plus 30 s ago.
  expect(clockAtLap({ lap: 5, currentLap: 10, laps: run, lapTime: 100, intoLapS: 30, now: NOW })).toBe(NOW - 530_000)
})

test('missing_lap_times_use_the_average', () => {
  const laps = run.map((l) => (l.lap === 8 ? lap(8, null) : l))
  expect(clockAtLap({ lap: 5, currentLap: 10, laps, lapTime: 90, intoLapS: 0, now: NOW })).toBe(NOW - 490_000)
})

test('planned_change_runs_at_todays_pace', () => {
  expect(clockAtLap({ lap: 13, currentLap: 10, laps: run, lapTime: 100, intoLapS: 30, now: NOW })).toBe(NOW + 270_000)
})

test('no_planned_time_without_a_lap_time', () => {
  expect(clockAtLap({ lap: 13, currentLap: 10, laps: run, lapTime: 0, intoLapS: 0, now: NOW })).toBeNull()
})

test('bounds_use_the_laps_run_for_past_and_current_stints', () => {
  const runs = [{ driver: 'a', first_lap: 1, last_lap: 12, laps: 12 }, { driver: 'b', first_lap: 13, last_lap: 20, laps: 8 }]
  expect(stintBounds({ id: 0, isDone: true, isCurrent: false, startLap: 0, endLap: 0 }, runs)).toEqual({ from: 0, to: 12 })
  expect(stintBounds({ id: 1, isDone: false, isCurrent: true, startLap: 20, endLap: 30 }, runs)).toEqual({ from: 12, to: 30 })
  expect(stintBounds({ id: 2, isDone: false, isCurrent: false, startLap: 30, endLap: 42 }, runs)).toEqual({ from: 30, to: 42 })
})
