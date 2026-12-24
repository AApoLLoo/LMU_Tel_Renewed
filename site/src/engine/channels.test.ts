import { demoLapTrace, DEMO_ME } from '../live/demo'
import type { LapSample } from '../protocol'
import { CHANNELS, resample } from './channels'

const lap = demoLapTrace(20, DEMO_ME)
const at = Array.from({ length: 100 }, (_, i) => i * 50)
const byId = (id: string) => CHANNELS.find((c) => c.id === id)!
const only = (p: Partial<LapSample>[]) => p.map((s, i) => ({ distance_m: i * 10, ...s }) as LapSample)

test('every_recorded_field_is_a_channel', () => {
  const read = new Set<string>()
  const spy = new Proxy(lap[0]!, { get: (t, k: string) => (read.add(k), t[k as keyof LapSample]) })
  for (const c of CHANNELS) c.read(spy, 0)
  const recorded = Object.keys(lap[0]!).filter((k) => !['distance_m', 'x', 'z'].includes(k))
  expect(recorded.filter((k) => !read.has(k))).toEqual([])
})

test('the_demo_fills_every_channel', () => {
  expect(CHANNELS.filter((c) => !resample(lap, at, c, c.wheels ? 3 : 0)).map((c) => c.id)).toEqual([])
})

test('a_channel_is_read_between_its_points_in_its_own_unit', () => {
  const s = only([{ ride_height: [0.05, 0, 0, 0], gear: 3 }, { ride_height: [0.07, 0, 0, 0], gear: 4 }])
  expect(resample(s, [0, 5, 10], byId('ride_height'), 0)).toEqual([50, expect.closeTo(60), expect.closeTo(70)])
  // A gear is one or the other, never 3.5.
  expect(resample(s, [0, 5, 10], byId('gear'))).toEqual([3, 3, 4])
})

test('what_the_game_left_empty_is_no_data', () => {
  const s = only([1, 2, 3].map(() => ({ drag: 0, ve_fraction: null, tyre_carcass_c: [-273.15, -273.15, -273.15, -273.15] as [number, number, number, number], brake_temp_c: [0, 400, 0, 0] as [number, number, number, number] })))
  expect(resample(s, [0, 10], byId('drag'))).toBeNull()
  expect(resample(s, [0, 10], byId('ve_fraction'))).toBeNull()
  expect(resample(s, [0, 10], byId('tyre_carcass_c'), 2)).toBeNull()
  expect(resample(s, [0, 10], byId('brake_temp_c'), 0)).toBeNull()
  expect(resample(s, [0, 10], byId('brake_temp_c'), 1)).toEqual([400, 400])
})

test('missing_points_are_bridged_not_read_as_zero', () => {
  const s = only([{ ve_fraction: 0.8 }, { ve_fraction: null }, { ve_fraction: 0.6 }])
  expect(resample(s, [10], byId('ve_fraction'))).toEqual([expect.closeTo(70)])
})
