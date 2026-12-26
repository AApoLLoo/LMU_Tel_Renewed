import * as f from './format'

test('examples', () => {
  expect(f.lapTime(100.323)).toBe('1:40.323')
  expect(f.lapTime(59.9996)).toBe('1:00.000')
  expect(f.gap(2.4)).toBe('+2.4')
  expect(f.gap(-0.8)).toBe('-0.8')
  expect(f.duration(3600 * 5 + 190)).toBe('5 h 03')
  expect(f.duration(12 * 60 + 5)).toBe('12 min 05')
  expect(f.duration(42)).toBe('42 s')
  expect(f.duration(-3)).toBe('0 s')
  expect(f.clock(5 * 3600 + 3 * 60 + 12)).toBe('05:03:12')
  expect(f.liters(12.4)).toBe('12.4 L')
  expect(f.liters(12.44, 2)).toBe('12.44 L')
  expect(f.percent(78)).toBe('78 %')
  expect(f.fraction(0.78)).toBe('78 %')
  expect(f.fraction(0.784, 1)).toBe('78.4 %')
  expect(f.celsius(92)).toBe('92 °C')
  expect(f.kpa(172)).toBe('172 kPa')
  expect(f.seconds(62)).toBe('62.0 s')
})

test('missing values wait', () => {
  const all = [f.lapTime, f.gap, f.duration, f.clock, f.liters, f.percent, f.fraction, f.celsius, f.kpa, f.seconds]
  for (const fn of all) {
    for (const v of [null, undefined, NaN, Infinity, -Infinity]) {
      expect(fn(v)).toBe(f.WAITING)
    }
  }
  expect(f.WAITING).toBe('—')
})

test('a_moment_is_told_from_today', () => {
  const at = (day: number, h: number) => new Date(2026, 11, day, h, 5).getTime()
  const now = at(25, 9)
  expect(f.momentText(at(25, 1), now)).toBe("aujourd'hui à 01:05")
  expect(f.momentText(at(24, 23), now)).toBe('hier à 23:05')
  expect(f.momentText(at(12, 21), now)).toBe('le 12/12 à 21:05')
})

test('speed_in_kmh', () => {
  expect(f.kmh(287.6)).toBe('288 km/h')
  expect(f.kmh(null)).toBe(f.WAITING)
})

test('a race to come', () => {
  const hour = 3_600_000
  expect(f.countdown(48 * hour)).toBe('dans 2 jours')
  expect(f.countdown(47.5 * hour)).toBe('dans 47 h 30')
  expect(f.countdown(5 * 60_000)).toBe('dans 5 min 00')
  expect(f.dayText(new Date(2027, 0, 3, 21).getTime())).toBe('dimanche 3 janvier à 21:00')
})
