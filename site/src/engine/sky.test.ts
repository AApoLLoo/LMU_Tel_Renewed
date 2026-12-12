import type { ForecastNode } from '../protocol'
import { raceStartTod, rainWindows, skyBands } from './sky'

test('le_mans_like_day_night_day', () => {
  const bands = skyBands({ startTodS: 16 * 3600, durationS: 86400, timeScale: 1 })
  expect(bands.map((b) => b.kind)).toEqual(['day', 'dusk', 'night', 'dawn', 'day'])
  expect(bands[1]!.from).toBeCloseTo(5.5 / 24)
  expect(bands[0]!.from).toBe(0)
  expect(bands[bands.length - 1]!.to).toBe(1)
  for (let i = 1; i < bands.length; i++) expect(bands[i]!.from).toBeCloseTo(bands[i - 1]!.to)
})

test('short_day_race_is_one_band', () => {
  expect(skyBands({ startTodS: 14 * 3600, durationS: 6 * 3600, timeScale: 1 })).toEqual([{ from: 0, to: 1, kind: 'day' }])
})

test('time_scale_speeds_up_the_sky', () => {
  // 6 h race at x4 covers a whole day of track time from 16:00.
  const bands = skyBands({ startTodS: 16 * 3600, durationS: 6 * 3600, timeScale: 4 })
  expect(bands.map((b) => b.kind)).toEqual(['day', 'dusk', 'night', 'dawn', 'day'])
})

test('race_start_time_of_day', () => {
  expect(raceStartTod(1.5 * 3600, 9.5 * 3600, 1)).toBe(16 * 3600)
  expect(raceStartTod(20 * 3600, 3600, 2)).toBe(18 * 3600)
})

test('rain_windows_merge_touching_nodes', () => {
  const nodes = [
    { start_fraction: 0, rain_chance: 10 },
    { start_fraction: 0.4, rain_chance: 60 },
    { start_fraction: 0.45, rain_chance: 70 },
    { start_fraction: 0.5, rain_chance: 20 },
  ] as ForecastNode[]
  expect(rainWindows(nodes)).toEqual([{ from: 0.4, to: 0.5 }])
})

test('rain_window_runs_to_the_flag_on_the_last_node', () => {
  expect(rainWindows([{ start_fraction: 0.8, rain_chance: 90 }] as ForecastNode[])).toEqual([{ from: 0.8, to: 1 }])
  expect(rainWindows([{ start_fraction: 0.8, rain_chance: null }] as ForecastNode[])).toEqual([])
})
