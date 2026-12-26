import type { DrivenRun } from '../protocol'
import { carName, progress, weather } from './progress'

const run = (day: string, laps_s: number[]): DrivenRun => ({
  session_id: day, track: 'Spa', kind: 'practice', at_ms: new Date(`${day}T21:00`).getTime(), driver: 'max', laps_s, first_lap: 0, vehicle: 'NMFS #59', class: 'GT3',
  compound: null, fuel_l: null, wetness: 0, setup: [], left_s: null, name: '', note: '', test_id: null,
})

test('month_after_month', () => {
  const { months, days } = progress([
    // Given in any order; the slow lap (traffic) does not count.
    run('2026-11-20', [139, 139.4, 139.2, 138.8, 139.1, 160]),
    run('2026-10-02', [141, 141.5]),
    run('2026-11-20', [138.5]),
    run('2026-12-05', [139.5, 140.5, 139.5, 140.5, 140]),
    run('2026-12-06', []),
  ])
  expect(months.map((m) => [m.month, m.laps, m.bestS])).toEqual([['2026-10', 2, 141], ['2026-11', 6, 138.5], ['2026-12', 5, 139.5]])
  expect(months.map((m) => m.gainS && Number(m.gainS.toFixed(2)))).toEqual([null, -2.5, 1])
  // Two laps, or one, do not tell how even they are.
  expect(months.map((m) => m.evenS && Number(m.evenS.toFixed(2)))).toEqual([null, 0.1, 0.5])
  expect(days.map((d) => [new Date(d.ms).getDate(), d.bestS])).toEqual([[2, 141], [20, 138.5], [5, 139.5]])
})

test('nothing_driven_says_nothing', () => expect(progress([run('2026-12-06', [])])).toEqual({ months: [], days: [] }))

test('the_same_car_under_another_number', () => {
  expect(carName('Equipe Test 2026 #21:LM')).toBe('Equipe Test 2026')
  expect(carName('Equipe #1 Racing')).toBe('Equipe')
  expect(carName('Equipe Test')).toBe('Equipe Test')
})

test('weather_is_only_said_when_known', () => {
  expect([0, 0.05, 0.06, null].map((wetness) => weather({ wetness }))).toEqual(['dry', 'dry', 'wet', null])
})
