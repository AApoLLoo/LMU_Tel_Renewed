import { timeToLine } from './timeToLine'

test('time_to_line_from_distance_and_speed', () => {
  expect(timeToLine(12000, 13626, 180)).toBeCloseTo(32.52, 1)
})

test('no_time_to_line_when_stopped_or_unknown', () => {
  expect(timeToLine(12000, 13626, 0)).toBeNull()
  expect(timeToLine(12000, 13626, 9)).toBeNull()
  expect(timeToLine(null, 13626, 180)).toBeNull()
  expect(timeToLine(12000, null, 180)).toBeNull()
  expect(timeToLine(12000, 13626, null)).toBeNull()
})
