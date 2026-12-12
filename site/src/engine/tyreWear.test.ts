import type { LapRecord } from '../protocol'
import { tyreWear, wearFromLaps } from './tyreWear'

test('wear_rate_over_the_current_set', () => {
  const w = tyreWear([
    { lap: 10, wear: [0.9, 0.9, 0.9, 0.9] },
    { lap: 11, wear: [1, 1, 1, 1] }, // new set
    { lap: 12, wear: [0.98, 0.97, 0.98, 0.98] },
    { lap: 14, wear: [0.94, 0.91, 0.94, 0.94] },
  ])!
  w.perLap.forEach((r, i) => expect(r).toBeCloseTo([0.02, 0.03, 0.02, 0.02][i]!, 6))
  expect(w.lapsLeft).toBe(Math.floor((0.91 - 0.3) / 0.03))
})

test('wear_needs_two_laps', () => {
  expect(tyreWear([{ lap: 3, wear: [1, 1, 1, 1] }])).toBeNull()
  expect(tyreWear([])).toBeNull()
})

test('unknown_wear_gives_no_rate', () => {
  const w = tyreWear([{ lap: 1, wear: [null, 1, 1, 1] }, { lap: 2, wear: [null, 1, 1, 1] }])!
  expect(w.perLap[0]).toBeNull()
  expect(w.lapsLeft).toBeNull()
})

test('wear_history_comes_from_laps', () => {
  const lap = (n: number, tyre_wear: (number | null)[] | undefined) => ({ lap: n, tyre_wear }) as unknown as LapRecord
  expect(wearFromLaps([lap(1, [null, null, null, null]), lap(2, [0.9, 0.9, 0.9, 0.9]), lap(3, undefined)])).toEqual([{ lap: 2, wear: [0.9, 0.9, 0.9, 0.9] }])
})
