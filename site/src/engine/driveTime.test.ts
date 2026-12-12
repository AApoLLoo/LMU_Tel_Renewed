import type { LapRecord } from '../protocol'
import { calculateDriveTime, drivenSeconds, NEAR_MAX_MARGIN } from './driveTime'
import type { Driver } from './types'

const H = 3600
const driver = (n: number, drivenS = 0): Driver => ({ user: `d${n}`, color: '#fff', drivenS })

const run = (drivers: Driver[], over: Partial<Parameters<typeof calculateDriveTime>[0]> = {}) =>
  calculateDriveTime({ drivers, activeDriver: 'd1', raceTimeRemaining: 10 * H, minSeconds: 0, maxSeconds: 0, ...over })

describe('calculateDriveTime', () => {
  it('limits off: everyone OK, toMax null, toMin 0, no risk', () => {
    const { rows, minAtRisk } = run([driver(1, 5 * H), driver(2)])
    expect(rows.map((r) => r.status)).toEqual(['OK', 'OK'])
    expect(rows.every((r) => r.toMax === null && r.toMin === 0)).toBe(true)
    expect(minAtRisk).toBe(false)
  })

  it('OVER_MAX when driven >= max (even if not active)', () => {
    const { rows } = run([driver(1), driver(2, 4 * H)], { maxSeconds: 4 * H })
    expect(rows[1]!.status).toBe('OVER_MAX')
    expect(rows[1]!.toMax).toBe(0)
  })

  it('NEAR_MAX only for the active driver inside the margin', () => {
    const driven = 4 * H - NEAR_MAX_MARGIN
    const { rows } = run([driver(1, driven), driver(2, driven)], { maxSeconds: 4 * H })
    expect(rows[0]!.status).toBe('NEAR_MAX')
    expect(rows[0]!.isActive).toBe(true)
    expect(rows[0]!.toMax).toBe(NEAR_MAX_MARGIN)
    expect(rows[1]!.status).toBe('OK')
  })

  it('NEEDS_TIME below the minimum, with toMin', () => {
    const { rows } = run([driver(1, H), driver(2, 2 * H)], { minSeconds: 2 * H })
    expect(rows[0]).toMatchObject({ status: 'NEEDS_TIME', toMin: H })
    expect(rows[1]).toMatchObject({ status: 'OK', toMin: 0 })
  })

  it('a driver with no lap counts 0', () => {
    const { rows } = run([driver(1), driver(2)], { minSeconds: H })
    expect(rows[1]).toMatchObject({ driven: 0, toMin: H, status: 'NEEDS_TIME' })
  })

  it('toMax is the time left before the max', () => {
    const { rows } = run([driver(1, H), driver(2)], { maxSeconds: 3 * H })
    expect(rows[0]!.toMax).toBe(2 * H)
    expect(rows[1]!.toMax).toBe(3 * H)
  })

  it('OVER_MAX wins over NEEDS_TIME / NEAR_MAX', () => {
    const { rows } = run([driver(1, 5 * H)], { minSeconds: 6 * H, maxSeconds: 4 * H })
    expect(rows[0]!.status).toBe('OVER_MAX')
  })

  it('minAtRisk when remaining minimums exceed the race time left', () => {
    const drivers = [driver(1, H), driver(2, 0), driver(3, 0)] // needs 1h + 2h + 2h = 5h with min 2h
    expect(run(drivers, { minSeconds: 2 * H, raceTimeRemaining: 4 * H }).minAtRisk).toBe(true)
    expect(run(drivers, { minSeconds: 2 * H, raceTimeRemaining: 5 * H }).minAtRisk).toBe(false)
  })
})

test('drive_time_sums_lap_times_per_driver', () => {
  const lap = (n: number, driver: string, lap_time: number | null): LapRecord =>
    ({ session_id: 's', lap: n, driver, lap_time, fuel_used: null, ve_used: null, invalidated: n === 2, pit_lap: false, sectors_s: [null, null, null], tyre_wear: [null, null, null, null], stationary_s: null })
  expect(drivenSeconds([lap(1, 'a', 100), lap(2, 'a', 101.5), lap(3, 'b', 99), lap(4, 'b', null)])).toEqual({ a: 201.5, b: 99 })
})
