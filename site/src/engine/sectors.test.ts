import type { LapRecord } from '../protocol'
import { driverSectors } from './sectors'

const lap = (n: number, driver: string, sectors_s: LapRecord['sectors_s'], over: Partial<LapRecord> = {}): LapRecord => ({
  session_id: 's', lap: n, driver, lap_time: 100, fuel_used: 3, ve_used: null, invalidated: false, pit_lap: false, sectors_s, tyre_wear: [null, null, null, null], stationary_s: null, ...over,
})

test('driver_sectors_best_and_theoretical', () => {
  const out = driverSectors([
    lap(1, 'a', [31, 35, 34]),
    lap(2, 'a', [30, 36, 35]),
    lap(3, 'a', [20, 20, 20], { invalidated: true }),
    lap(4, 'a', [20, 20, 20], { pit_lap: true }),
    lap(5, 'b', [32, 34, null]),
  ])
  expect(out).toEqual([
    { driver: 'a', best: [30, 35, 34], theoretical: 99 },
    { driver: 'b', best: [32, 34, null], theoretical: null },
  ])
})

test('laps_without_sectors_give_empty_bests', () => {
  expect(driverSectors([lap(1, 'a', [null, null, null])])).toEqual([{ driver: 'a', best: [null, null, null], theoretical: null }])
})
