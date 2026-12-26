import { fromUtcMinute, isAway, toUtcMinute, type Away } from './availability'

const at = (day: number, h: number, m = 0) => Date.UTC(2026, 11, day, h, m)
const night: Away[] = [[23 * 60, 7 * 60]]

test('an_absence_past_midnight_covers_both_days', () => {
  expect(isAway(night, at(26, 22), at(26, 23))).toBe(false)
  expect(isAway(night, at(26, 22), at(26, 23, 1))).toBe(true)
  expect(isAway(night, at(27, 3), at(27, 4))).toBe(true)
  expect(isAway(night, at(27, 7), at(27, 8))).toBe(false)
  expect(isAway(night, at(28, 6, 59), at(28, 9)), 'the next night too').toBe(true)
})

test('an_absence_inside_the_stint_counts', () => {
  expect(isAway([[12 * 60, 13 * 60]], at(26, 11), at(26, 15))).toBe(true)
  expect(isAway([[12 * 60, 13 * 60]], at(26, 13), at(26, 15))).toBe(false)
  expect(isAway([[60, 60]], at(26, 11), at(26, 12)), 'the same time twice: the whole day').toBe(true)
  expect(isAway([], at(26, 0), at(27, 0))).toBe(false)
  expect(isAway(undefined, at(26, 0), at(27, 0))).toBe(false)
})

test('a_local_time_is_kept_in_universal_time', () => {
  for (const text of ['00:00', '07:05', '23:59']) expect(fromUtcMinute(toUtcMinute(text)!)).toBe(text)
  expect(toUtcMinute('')).toBeNull()
})
