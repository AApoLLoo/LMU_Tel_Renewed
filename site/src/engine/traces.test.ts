import type { LapSample } from '../protocol'
import { advance, compareLaps, cornerLosses, reasonOf, timeline } from './traces'

const STRAIGHT = 250
const CORNER_AT = 1000
const BACK_TO_SPEED_M = 300
const LENGTH = 2000

/** A lap of one corner: full speed, braking from `brakeAt` down to `minSpeed` at the corner, then full throttle from `throttleAt`. */
function lap({ brakeAt = 850, minSpeed = 100, throttleAt = 1050 } = {}): LapSample[] {
  const out: LapSample[] = []
  for (let d = 0; d <= LENGTH; d += 2) {
    let speed = STRAIGHT
    let throttle = 1
    let brake = 0
    if (d >= brakeAt && d < CORNER_AT) {
      speed = STRAIGHT - ((STRAIGHT - minSpeed) * (d - brakeAt)) / (CORNER_AT - brakeAt)
      throttle = 0
      brake = 1
    } else if (d >= CORNER_AT && d < throttleAt) {
      speed = minSpeed
      throttle = 0.3
    } else if (d >= throttleAt && d < throttleAt + BACK_TO_SPEED_M) {
      speed = minSpeed + ((STRAIGHT - minSpeed) * (d - throttleAt)) / BACK_TO_SPEED_M
    }
    out.push({ distance_m: d, speed_kmh: speed, x: d, z: 0, throttle, brake, steering: d >= brakeAt && d < throttleAt ? 0.4 : 0, gear: speed > 200 ? 6 : 3 } as LapSample)
  }
  return out
}

test('timeline_integrates_speed_then_fits_the_lap_time', () => {
  const flat = Array.from({ length: 11 }, (_, i) => ({ distance_m: i * 100, speed_kmh: 180 }) as LapSample)
  // 1000 m at 50 m/s: 20 s.
  expect(timeline(flat, null)[10]).toBeCloseTo(20)
  expect(timeline(flat, 21)[10]).toBeCloseTo(21)
  expect(timeline(flat, 21)[5]).toBeCloseTo(10.5)
})

test('same_lap_loses_nothing', () => {
  const a = compareLaps({ samples: lap(), lapTime: null }, { samples: lap(), lapTime: null })!
  expect(a.d[1]! - a.d[0]!).toBe(5)
  expect(Math.max(...a.delta.map(Math.abs))).toBeLessThan(1e-9)
  const corners = cornerLosses(a)
  expect(corners).toHaveLength(1)
  expect(corners[0]!.lossS).toBeCloseTo(0)
})

test('corner_loss_names_braking_speed_and_throttle', () => {
  const a = compareLaps({ samples: lap(), lapTime: null }, { samples: lap({ brakeAt: 830, minSpeed: 94, throttleAt: 1070 }), lapTime: null })!
  const [c] = cornerLosses(a)
  expect(c!.n).toBe(1)
  expect(c!.lossS).toBeGreaterThan(0.2)
  expect(c!.brakeDiffM).toBe(-20)
  expect(c!.minSpeedDiff).toBeCloseTo(-6)
  expect(c!.throttleDiffM).toBe(20)
  expect(reasonOf(c!)).toBe('freine 20 m plus tôt · 6 km/h de moins au point de corde · remet les gaz 20 m plus tard')
  // The cumulated gap ends where the corner leaves it: on the straight after, nothing more is lost.
  expect(a.delta[a.delta.length - 1]).toBeCloseTo(c!.lossS, 2)
})

test('braking_before_the_reference_leaves_top_speed_is_still_found', () => {
  // Two corners in a row: on the second, the lap brakes before the point where the reference leaves top speed.
  const two = (o = {}) => [...lap(), ...lap(o).map((s) => ({ ...s, distance_m: s.distance_m + LENGTH + 2 }))]
  const a = compareLaps({ samples: two(), lapTime: null }, { samples: two({ brakeAt: 830 }), lapTime: null })!
  const [first, second] = cornerLosses(a)
  expect(first!.brakeDiffM).toBe(0)
  expect(second!.brakeDiffM).toBe(-20)
})

test('the_replay_moves_at_the_speed_of_the_lap', () => {
  const time = [0, 1, 3, 4]
  expect(advance(time, 0, 0.5)).toBeCloseTo(0.5)
  expect(advance(time, 0.5, 1.5)).toBeCloseTo(1.5)
  expect(advance(time, 1.5, 100)).toBe(3)
})

test('the_lap_and_the_reference_share_one_clock', () => {
  const a = compareLaps({ samples: lap(), lapTime: 30 }, { samples: lap(), lapTime: 31 })!
  expect(a.time.at(-1)).toBeCloseTo(31)
  expect(a.time.at(-1)! - a.delta.at(-1)!).toBeCloseTo(30)
})

test('no_comparison_without_samples', () => {
  expect(compareLaps({ samples: [], lapTime: 100 }, { samples: lap(), lapTime: null })).toBeNull()
})
