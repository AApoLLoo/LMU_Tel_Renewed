import type { LapRecord } from '../protocol'
import { driverPace } from './driverPace'

const lap = (n: number, driver: string, lap_time: number | null, over: Partial<LapRecord> = {}): LapRecord => ({
  session_id: 's', lap: n, driver, lap_time, fuel_used: 3, ve_used: null, invalidated: false, pit_lap: false,
  sectors_s: [null, null, null], tyre_wear: [null, null, null, null], stationary_s: null, ...over,
})

test('driver_pace_from_valid_green_laps', () => {
  const rows = driverPace([
    lap(1, 'a', 100), lap(2, 'a', 102), lap(3, 'a', 90, { invalidated: true, fuel_used: 4.5 }), lap(4, 'a', 180, { pit_lap: true, fuel_used: null }),
    lap(5, 'b', 101, { fuel_used: 2.8, ve_used: 0.05 }),
  ])
  expect(rows).toEqual([
    { driver: 'a', laps: 2, avg: 101, best: 100, spread: 1, fuelPerLap: 3.5, vePerLap: null },
    { driver: 'b', laps: 1, avg: 101, best: 101, spread: null, fuelPerLap: 2.8, vePerLap: 0.05 },
  ])
})

test('driver_without_valid_lap_has_no_pace', () => {
  expect(driverPace([lap(1, 'a', null, { pit_lap: true, fuel_used: null })])).toEqual([
    { driver: 'a', laps: 0, avg: null, best: null, spread: null, fuelPerLap: null, vePerLap: null },
  ])
})
