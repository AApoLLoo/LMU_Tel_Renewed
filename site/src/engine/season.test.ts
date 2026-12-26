import type { Ghost, RaceResult, SeasonSession } from '../protocol'
import { friendPoints, seasons } from './season'

const day = (y: number, m: number) => new Date(y, m, 15, 12).getTime()
const result = (o: Partial<RaceResult> = {}): RaceResult => ({ finish_status: 1, position: 8, class_position: 5, cars: 30, class_cars: 12, laps: 50, vehicle_id: 1, vehicle: 'Auto', class: 'GT3', ended_at_ms: 0, ...o })
let n = 0
const session = (o: Partial<SeasonSession> = {}): SeasonSession => ({ session_id: `s${++n}`, kind: 'race', track: 'Spa', started_at_ms: day(2026, 5), drivers: [{ driver: 'max', laps: 50, driven_s: 3600 }], best_lap_s: 130, result: result(), ...o })

test('each_year_counts_its_hours_and_its_races', () => {
  const [now, before] = seasons([
    session({ result: result({ class_position: 1 }) }),
    session({ started_at_ms: day(2026, 7), result: result({ class_position: 3 }) }),
    session({ result: result({ class_position: 4 }) }),
    session({ kind: 'practice', result: null }),
    session({ started_at_ms: day(2025, 2) }),
  ], null)
  expect(now).toMatchObject({ year: 2026, drivenS: 4 * 3600, started: 3, finished: 3, podiums: 2, wins: 1, unknown: 0 })
  // The latest first, races only.
  expect(now!.races.map((r) => r.result!.class_position)).toEqual([3, 1, 4])
  expect(before).toMatchObject({ year: 2025, started: 1, podiums: 0 })
})

test('a_race_not_finished_gives_no_podium', () => {
  const [y] = seasons([session({ result: result({ finish_status: 2, class_position: 2 }) }), session({ result: result({ finish_status: 3, class_position: 1 }) })], null)
  expect(y).toMatchObject({ started: 2, finished: 0, podiums: 0, wins: 0 })
})

test('a_race_without_a_kept_result_is_told_apart', () => {
  const [y] = seasons([session({ result: null }), session()], null)
  expect(y).toMatchObject({ started: 2, finished: 1, unknown: 1 })
})

test('a_race_never_driven_was_not_started_and_the_one_being_run_is_not_over', () => {
  const live = session({ session_id: 'now', result: null })
  const [y] = seasons([session({ drivers: [], result: null }), live], 'now')
  expect(y).toMatchObject({ started: 0, unknown: 0, drivenS: 3600 })
  expect(y!.races).toEqual([])
  expect(seasons([session({ drivers: [], result: null })], null)).toEqual([])
})

test('hours_are_told_by_driver_the_most_first', () => {
  const [y] = seasons([
    session({ drivers: [{ driver: 'max', laps: 10, driven_s: 1000 }, { driver: 'léa', laps: 10, driven_s: 1500 }] }),
    session({ drivers: [{ driver: 'max', laps: 9, driven_s: 900 }] }),
  ], null)
  expect(y!.drivers).toEqual([{ driver: 'max', drivenS: 1900 }, { driver: 'léa', drivenS: 1500 }])
})

const ghost = (id: string, of: string | null, pc: string, time: number, o: Partial<Ghost> = {}): Ghost => ({ id, of, pc, name: pc, track: 'Spa', class: 'GT3', vehicle: 'Auto', lap_time_s: time, at_ms: day(2026, 5), gone: false, ...o })

test('a_point_for_each_friend_beaten_in_each_challenge', () => {
  const ghosts = [
    ghost('a', null, 'max', 130), ghost('b', 'a', 'léa', 129), ghost('c', 'a', 'tom', 131),
    ghost('d', null, 'léa', 100), ghost('e', 'd', 'max', 101, { name: 'Max' }),
    // Nobody answered it, and another year.
    ghost('f', null, 'tom', 90), ghost('g', null, 'tom', 90, { at_ms: day(2025, 5) }), ghost('h', 'g', 'max', 91, { at_ms: day(2025, 5) }),
  ]
  const list = { me: 'max', ghosts, coming: [], problem: null }
  expect(friendPoints(list, 2026)).toEqual([{ pc: 'léa', name: 'léa', points: 3, wins: 2 }, { pc: 'max', name: 'max', points: 1, wins: 0 }, { pc: 'tom', name: 'tom', points: 0, wins: 0 }])
  expect(friendPoints(list, 2025)).toEqual([{ pc: 'tom', name: 'tom', points: 1, wins: 1 }, { pc: 'max', name: 'max', points: 0, wins: 0 }])
  expect(friendPoints(list, 2024)).toEqual([])
})
