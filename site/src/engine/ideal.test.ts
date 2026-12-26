import type { LapSample } from '../protocol'
import { idealLap, type TimedLap } from './ideal'

const LENGTH = 3000
/** Two corners, at 1000 and 2000 m, each taken at its own speed; 200 km/h elsewhere. */
function samples(first: number, second: number, to = LENGTH): LapSample[] {
  const out: LapSample[] = []
  for (let d = 0; d <= to; d += 10) {
    const [at, min] = d < 1500 ? [1000, first] : [2000, second]
    const near = Math.abs(d - at)
    out.push({ distance_m: d, speed_kmh: near < 200 ? min + ((200 - min) * near) / 200 : 200 } as LapSample)
  }
  return out
}
const seconds = (s: LapSample[]) => s.slice(1).reduce((t, b, i) => t + ((b.distance_m - s[i]!.distance_m) * 3.6 * 2) / (b.speed_kmh + s[i]!.speed_kmh), 0)
const lap = (n: number, first: number, second: number): TimedLap => { const s = samples(first, second); return { lap: n, samples: s, lapTime: seconds(s) } }

test('the_best_of_each_corner_makes_the_lap', () => {
  // The first corner is best in lap 3, the second in lap 5; lap 7 is best nowhere.
  const [a, b, c] = [lap(3, 100, 60), lap(5, 90, 80), lap(7, 80, 50)]
  const both = lap(9, 100, 80)
  const ideal = idealLap([c, a, b])!
  expect(ideal.best).toBe(5)
  expect(ideal.bestS).toBe(b.lapTime)
  expect(ideal.idealS).toBeCloseTo(both.lapTime, 2)
  expect(ideal.corners.map((x) => [x.n, x.apex, x.lap])).toEqual([[1, 1000, 3], [2, 2000, 5]])
  expect(ideal.corners[0]!.gainS).toBeCloseTo(b.lapTime - both.lapTime, 2)
  expect(ideal.corners[1]!.gainS).toBe(0)
  expect(ideal.corners.map((x) => x.why)).toEqual(['10 km/h de moins au point de corde', ''])
})

test('a_lap_with_half_a_trace_gives_nothing', () => {
  const half: TimedLap = { lap: 1, samples: samples(150, 150, 1500), lapTime: 30 }
  expect(idealLap([half, lap(2, 100, 80)])).toBeNull()
  const late: TimedLap = { lap: 1, samples: samples(150, 150).slice(50), lapTime: 40 }
  expect(idealLap([late, lap(2, 100, 80)])).toBeNull()
  const kept = idealLap([{ ...half, lapTime: 200 }, lap(2, 100, 80), lap(3, 110, 70)])!
  expect(kept.corners.map((c) => c.lap)).toEqual([3, 2])
})

test('two_laps_are_needed', () => {
  expect(idealLap([])).toBeNull()
  expect(idealLap([lap(1, 100, 80)])).toBeNull()
  expect(idealLap([lap(1, 100, 80), { lap: 2, samples: [], lapTime: 60 }])).toBeNull()
  // No corner: a straight says nothing.
  const flat = { samples: samples(200, 200), lapTime: 54 }
  expect(idealLap([{ lap: 1, ...flat }, { lap: 2, ...flat }])).toBeNull()
})
