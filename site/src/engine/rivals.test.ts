import type { FieldHistory, FieldLap, FieldStop } from '../protocol'
import { classStintLaps, nextStop, rivalStints, threatOf } from './rivals'

const lap = (id: number, n: number, t: number | null = 100, pit = false, cls = 'LMP2'): FieldLap =>
  ({ vehicle_id: id, vehicle: `Car ${id}`, driver: `D${id}`, class: cls, lap: n, lap_time: t, pit, sectors_s: [null, null, null], end_s: null })
const stop = (id: number, n: number, inS: number | null = 1000, outS: number | null = 1060): FieldStop =>
  ({ vehicle_id: id, vehicle: `Car ${id}`, lap: n, pit_in_s: inS, pit_out_s: outS })

/** A car that ran `upTo` laps and stopped at each lap of `stops`. */
function car(id: number, upTo: number, stops: number[], cls = 'LMP2'): FieldHistory {
  return {
    laps: Array.from({ length: upTo }, (_, i) => lap(id, i + 1, i + 1 === 3 ? null : 100 + (i % 3), stops.includes(i + 1), cls)),
    stops: stops.map((n) => stop(id, n)),
  }
}
const merge = (...hs: FieldHistory[]): FieldHistory => ({ laps: hs.flatMap((h) => h.laps), stops: hs.flatMap((h) => h.stops) })

test('stints_split_at_stops_with_median_pace', () => {
  const s = rivalStints(car(1, 30, [12, 24]), 1, 'Car 1', 30)
  expect(s.map((x) => [x.fromLap, x.toLap, x.laps, x.done])).toEqual([[0, 12, 12, true], [12, 24, 12, true], [24, 30, 6, false]])
  expect(s[0]!.medianLapS).toBe(101) // lap 3 (no time) and the pit lap left out
  expect(s[0]!.stopS).toBe(60)
  expect(s[2]!.stopS).toBeNull()
})

test('regular_rival_high_confidence', () => {
  const s = rivalStints(car(1, 30, [12, 25]), 1, 'Car 1', 30)
  expect(nextStop(s, null)).toEqual({ lap: 25 + 12.5, confidence: 'high' })
})

test('irregular_stints_not_high', () => {
  const s = rivalStints(car(1, 30, [8, 20]), 1, 'Car 1', 30)
  expect(nextStop(s, null)?.confidence).toBe('medium')
})

test('one_stint_medium', () => {
  const s = rivalStints(car(1, 20, [14]), 1, 'Car 1', 20)
  expect(nextStop(s, null)).toEqual({ lap: 28, confidence: 'medium' })
})

test('no_stop_seen_low_confidence_from_class', () => {
  const h = merge(car(1, 40, [13, 26, 39]), car(2, 40, [15, 30]), car(3, 10, [], 'LMP2'))
  expect(classStintLaps(h, 'LMP2')).toBe(14)
  expect(classStintLaps(h, 'Hypercar')).toBeNull()
  const s = rivalStints(h, 3, 'Car 3', 10)
  expect(nextStop(s, 14)).toEqual({ lap: 14, confidence: 'low' })
  expect(nextStop(s, null)).toBeNull()
  // Already past the usual length: the stop is due next lap.
  expect(nextStop(rivalStints(h, 3, 'Car 3', 16), 14)).toEqual({ lap: 17, confidence: 'low' })
})

test('a_stint_whose_start_was_not_seen_says_nothing_of_the_length', () => {
  // The app opened at lap 100: the stop of lap 105 did not end a stint of 105 laps.
  const late = car(1, 140, [105, 130])
  const h = { ...late, laps: late.laps.filter((l) => l.lap > 100) }
  const one = { ...h, stops: h.stops.slice(0, 1) }
  expect(nextStop(rivalStints(one, 1, 'Car 1', 110), null)).toBeNull()
  expect(classStintLaps(one, 'LMP2')).toBeNull()
  // The class tells the length, his last stop when it began.
  expect(nextStop(rivalStints(one, 1, 'Car 1', 110), 30)).toEqual({ lap: 135, confidence: 'low' })
  // The stop itself is known all the same.
  expect(rivalStints(one, 1, 'Car 1', 110)[0]!.stopS).toBe(60)
  expect(nextStop(rivalStints(h, 1, 'Car 1', 140), null)).toEqual({ lap: 155, confidence: 'medium' })
  expect(classStintLaps(h, 'LMP2')).toBe(25)
})

test('threat_kinds', () => {
  const at = (lap: number) => ({ lap, confidence: 'high' as const })
  const loss = 60
  expect(threatOf({ gapS: 20, rivalStop: at(30), myStopLap: 28, pitLossS: loss })).toBe('undercut')
  expect(threatOf({ gapS: 20, rivalStop: at(26), myStopLap: 28, pitLossS: loss })).toBe('overcut')
  expect(threatOf({ gapS: -20, rivalStop: at(26), myStopLap: 28, pitLossS: loss })).toBe('undercut_risk')
  expect(threatOf({ gapS: -20, rivalStop: at(30), myStopLap: 28, pitLossS: loss })).toBe('overcut')
  expect(threatOf({ gapS: 65, rivalStop: at(30), myStopLap: 28, pitLossS: loss })).toBe('undercut')
  expect(threatOf({ gapS: 65.1, rivalStop: at(30), myStopLap: 28, pitLossS: loss })).toBe('out_of_reach')
  expect(threatOf({ gapS: 10, rivalStop: null, myStopLap: 28, pitLossS: loss })).toBe('out_of_reach')
})
