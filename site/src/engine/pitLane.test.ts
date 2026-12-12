import type { LapRecord } from '../protocol'
import { pitLaneLoss } from './pitLane'

const lap = (n: number, lap_time: number | null, over: Partial<LapRecord> = {}): LapRecord => ({
  session_id: 's', lap: n, driver: 'a', lap_time, fuel_used: 3, ve_used: null, invalidated: false, pit_lap: false,
  sectors_s: [null, null, null], tyre_wear: [null, null, null, null], stationary_s: null, ...over,
})

test('pit_lane_loss_from_a_stop', () => {
  // In-lap 140 s with 20 s stopped, out-lap 115 s, against 100 s laps: 255 − 200 − 20 = 35 s in the lane.
  const laps = [lap(1, 100), lap(2, 140, { pit_lap: true, stationary_s: 20 }), lap(3, 115, { pit_lap: true }), lap(4, 100)]
  expect(pitLaneLoss(laps, 100)).toBeCloseTo(35, 6)
})

test('pit_lane_loss_is_the_median_of_the_last_stops', () => {
  const stop = (n: number, extra: number) => [lap(n, 100 + extra, { pit_lap: true, stationary_s: 10 }), lap(n + 1, 100)]
  const laps = [...stop(1, 40), ...stop(10, 45), ...stop(20, 90)] // losses 30, 35, 80
  expect(pitLaneLoss(laps, 100)).toBeCloseTo(35, 6)
})

test('pit_lane_loss_needs_timed_laps_a_recorded_stop_and_a_reference', () => {
  expect(pitLaneLoss([lap(2, null, { pit_lap: true, stationary_s: 20 })], 100)).toBeNull()
  expect(pitLaneLoss([lap(2, 140, { pit_lap: true })], 100)).toBeNull() // recorded before stops were kept
  expect(pitLaneLoss([lap(2, 140, { pit_lap: true, stationary_s: 20 })], null)).toBeNull()
  expect(pitLaneLoss([lap(2, 101, { pit_lap: true, stationary_s: 20 })], 100)).toBeNull() // no time lost: not a measurement
})
