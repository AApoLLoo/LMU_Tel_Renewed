import { demoSnapshot } from '../live/demo'
import type { Field, FieldVehicle } from '../protocol'
import { liveOf } from './live'

const any = demoSnapshot(4500).field!
const car = (over: Partial<FieldVehicle>): FieldVehicle => ({ ...any.vehicles[0]!, is_player: false, class: 'GT3', laps_behind_leader: 0, in_pits: false, in_garage: false, finish_status: 0, ...over })
const me = car({ is_player: true, driver: 'Max', class_position: 2, gap_leader_s: 80 })
const field = (vehicles: FieldVehicle[]): Field => ({ ...any, vehicles })
const race = [car({ class: 'Hyper', class_position: 1, gap_leader_s: 0 }), car({ driver: 'Zoé', class_position: 1, gap_leader_s: 76.8 }), me, car({ driver: 'Léa', class_position: 3, gap_leader_s: 88.1 })]

test('my_race_reads_like_a_garage_card', () => {
  const l = liveOf(field(race))!
  expect([l.driver, l.class_position, l.class_cars, l.in_pits, l.finished]).toEqual(['Max', 2, 3, false, false])
  expect([l.ahead!.driver, l.ahead!.gap_s.toFixed(1), l.behind!.driver, l.behind!.gap_s.toFixed(1)]).toEqual(['Zoé', '3.2', 'Léa', '8.1'])
  const with1 = (over: Partial<FieldVehicle>) => liveOf(field(race.map((v, i) => (i === 1 ? { ...v, ...over } : v))))!
  for (const over of [{ in_pits: true }, { in_garage: true }, { laps_behind_leader: 1 }, { gap_leader_s: null }]) expect(with1(over).ahead).toBeNull()
  expect(liveOf(field(race.map((v) => (v === me ? { ...v, in_pits: true, finish_status: 1 } : v))))).toMatchObject({ in_pits: true, finished: true, ahead: null, behind: null })
})

test('no_car_of_mine_no_race', () => {
  expect(liveOf(null)).toBeNull()
  expect(liveOf(field(race.filter((v) => v !== me)))).toBeNull()
})
