import type { LapRecord } from '../protocol'
import { splitTyreStints } from './tyreDeg'

const lap = (n: number, over: Partial<LapRecord> = {}): LapRecord => ({
  session_id: 's', lap: n, driver: 'a', lap_time: 100, fuel_used: 3, ve_used: 0.01, invalidated: false, pit_lap: false, sectors_s: [null, null, null], tyre_wear: [null, null, null, null], stationary_s: null, ...over,
})

describe('splitTyreStints', () => {
  it('tyre_stints_split_on_pit_laps', () => {
    // Lap 2 is an in-lap; laps 5 and 6 are the in-lap and out-lap of one stop.
    const laps = [lap(1), lap(2, { pit_lap: true }), lap(3, { driver: 'b' }), lap(4), lap(5, { pit_lap: true }), lap(6, { pit_lap: true }), lap(7)]
    const stints = splitTyreStints(laps, 'Soft')
    expect(stints.map((s) => s.laps.length)).toEqual([2, 3, 2])
    expect(stints.map((s) => s.stint)).toEqual([1, 2, 3])
    expect(stints[1]!.laps.map((l) => l.age)).toEqual([1, 2, 3])
    expect(stints[1]!.driver).toBe('b')
    // Laps carry no compound: only the stint the car is on now has one.
    expect(stints.map((s) => s.compound)).toEqual([null, null, 'Soft'])
  })

  it('skips laps without a positive lap time', () => {
    const stints = splitTyreStints([lap(1), lap(2, { lap_time: 0 }), lap(3, { lap_time: null }), lap(4)], null)
    expect(stints).toHaveLength(1)
    expect(stints[0]!.laps.map((l) => l.age)).toEqual([1, 2])
  })

  it('computes the slope ignoring out-lap, in-lap and traffic laps', () => {
    const times = Array.from({ length: 12 }, (_, i) => 100 + 0.1 * (i + 1))
    times[0]! += 5 // out-lap
    times[5]! += 10 // traffic lap
    times[11]! += 8 // in-lap
    const first = times.map((lap_time, i) => lap(i + 1, { lap_time, pit_lap: i === 11 }))
    const stints = splitTyreStints([...first, lap(13)], null)
    expect(stints[0]!.slope).toBeCloseTo(0.1, 6)
  })

  it('leaves invalidated laps out of the slope', () => {
    const laps = Array.from({ length: 8 }, (_, i) => lap(i + 1, { lap_time: 100 + 0.2 * (i + 1) }))
    laps[4] = { ...laps[4]!, lap_time: 90, invalidated: true }
    expect(splitTyreStints(laps, null)[0]!.slope).toBeCloseTo(0.2, 6)
  })

  it('keeps the last lap of the final stint (not an in-lap)', () => {
    const laps = Array.from({ length: 6 }, (_, i) => lap(i + 1, { lap_time: 100 + 0.2 * (i + 1) }))
    expect(splitTyreStints(laps, null)[0]!.slope).toBeCloseTo(0.2, 6)
  })

  it('returns a null slope with too few usable laps', () => {
    // 4 laps -> out-lap removed -> 3 points
    const laps = Array.from({ length: 4 }, (_, i) => lap(i + 1))
    expect(splitTyreStints(laps, null)[0]!.slope).toBeNull()
  })
})
