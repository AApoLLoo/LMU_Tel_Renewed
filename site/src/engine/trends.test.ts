import type { LapRecord } from '../protocol'
import { fuelCorrectedPace, tyreTrend, type TyreSample } from './trends'

const lap = (n: number, t: number | null, fuel = 3, o: Partial<LapRecord> = {}): LapRecord => ({
  session_id: 's', lap: n, driver: 'max', lap_time: t, fuel_used: fuel, ve_used: null, invalidated: false, pit_lap: false,
  sectors_s: [null, null, null], tyre_wear: [null, null, null, null], stationary_s: null, ...o,
})

test('heavier_car_is_corrected_faster', () => {
  // 30 L now; laps burnt 3 L each: 33 L left after lap 3, 36 L after lap 2.
  const p = fuelCorrectedPace([lap(2, 101), lap(3, 101), lap(4, 101)], 30)
  expect(p.map((x) => x.lap)).toEqual([2, 3, 4])
  expect(p[0]!.corrected).toBeCloseTo(101 - 0.03 * 36)
  expect(p[2]!.corrected).toBeCloseTo(101 - 0.03 * 30)
  expect(p[0]!.corrected).toBeLessThan(p[2]!.corrected)
})

test('pit_and_invalid_laps_excluded', () => {
  const p = fuelCorrectedPace([lap(1, 100), lap(2, 160, 3, { pit_lap: true }), lap(3, 101), lap(4, 99, 3, { invalidated: true }), lap(5, null), lap(6, 101)], 30)
  // The stint runs after the pit lap; the invalidated and untimed laps still burnt fuel but give no pace.
  expect(p.map((x) => x.lap)).toEqual([3, 6])
  expect(p[0]!.corrected).toBeCloseTo(101 - 0.03 * 39)
})

const sample = (lap: number, pressure: number, surface = 90): TyreSample => ({
  lap, surface: [surface, 85, 80, 80], carcass: [88, 86, 84, 84], inner: [92, 90, 88, null], pressure: [pressure, 170, 165, 165], optimal: [85, 85, 85, null],
})

test('pressure_slope_per_lap', () => {
  const t = tyreTrend([sample(1, 170), sample(2, 171), sample(3, 172), sample(4, 173)])
  expect(t[0]!.pressurePerLap).toBeCloseTo(1)
  expect(t[1]!.pressurePerLap).toBeCloseTo(0)
  expect(tyreTrend([sample(1, 170)])[0]!.pressurePerLap).toBeNull()
})

test('layers_compared_to_optimal', () => {
  const t = tyreTrend([sample(1, 170, 70), sample(2, 170, 90)])
  expect(t[0]!.layersVsOptimal).toEqual([5, 3, 7])
  expect(t[3]!.layersVsOptimal).toEqual([null, null, null])
  expect(tyreTrend([])).toEqual([])
})
