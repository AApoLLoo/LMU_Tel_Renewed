import type { LapRecord, RaceRecord, Seal, Stint } from '../protocol'
import { DEFAULT_PLAN, type FrozenStint } from '../strategy/plan'
import { posterOf } from './poster'

const own = (lap: number, o: Partial<LapRecord> = {}): LapRecord => ({
  session_id: 's', lap, driver: 'max', lap_time: 100, fuel_used: null, ve_used: null, invalidated: false, pit_lap: false, sectors_s: [null, null, null], tyre_wear: [null, null, null, null], stationary_s: null, ...o,
})
const stints: Stint[] = [{ driver: 'max', first_lap: 1, last_lap: 3, laps: 3 }, { driver: 'léa', first_lap: 4, last_lap: 7, laps: 4 }]
const laps = [1, 2, 3, 4, 5, 6, 7].map((lap) => own(lap, { driver: lap > 3 ? 'léa' : 'max', pit_lap: lap === 3, lap_time: lap === 5 ? 98 : 100 }))
const record = (o: Partial<RaceRecord> = {}): RaceRecord => ({
  session: { session_id: 's', kind: 'race', track: 'Spa', started_at_ms: new Date(2026, 5, 7, 20).getTime() }, laps, stints, field: { laps: [], stops: [] }, cautions: [], plan: null, seal: null,
  result: { finish_status: 1, position: 8, class_position: 3, cars: 30, class_cars: 12, laps: 7, vehicle_id: 1, vehicle: 'Auto', class: 'LMGT3', ended_at_ms: 0 }, ...o,
})
const frozen = (driver: string, laps: number): FrozenStint => ({ driver, laps, lapTime: 100, fuelPerLap: 3, vePerLap: 0, stopS: 40 })
const planned = (s: Record<string, FrozenStint>, session = 's') => ({ ...DEFAULT_PLAN, drivers: { max: { color: '#123456' } }, frozen: { session, stints: s } })
const seal = (o: Partial<Seal> = {}): Seal => ({ session_id: 's', track: 'Spa', at_ms: 0, lap: 0, opened: true, over: true, plan: { stops: [2, 5], laps: 8 }, stops: [3], laps: 7, class_position: 3, ...o })

test('the_race_on_one_picture', () => {
  expect(posterOf(record(), ['max', 'léa'])).toMatchObject({
    track: 'Spa', date: '07/06/2026', place: 'P3', where: 'sur 12 en LMGT3 · P8 sur 30 au général', laps: '7', stops: '1', best: { time: '1:38.000', driver: 'léa' },
    done: [{ driver: 'max', laps: 3 }, { driver: 'léa', laps: 4 }], planned: null,
  })
})

test('the_plan_is_the_sealed_one', () => {
  const p = posterOf(record({ seal: seal(), plan: planned({ 0: frozen('max', 4), 1: frozen('léa', 4) }) }), ['max', 'léa'])
  expect(p.planned!.map((r) => [r.driver, r.laps])).toEqual([['max', 2], ['léa', 3], [null, 3]])
  // Sealed during the race: what was already run is what it started from.
  expect(posterOf(record({ seal: seal({ lap: 4, plan: { stops: [6], laps: 8 } }) }), ['max', 'léa']).planned!.map((r) => r.laps)).toEqual([3, 3, 2])
  // Sealed as the stop ends, and in the lap the race then ended in.
  expect(posterOf(record({ seal: seal({ lap: 3, plan: { stops: [6], laps: 8 } }) }), ['max', 'léa']).planned!.map((r) => r.laps)).toEqual([3, 3, 2])
  expect(posterOf(record({ seal: seal({ lap: 7, plan: { stops: [], laps: 8 } }) }), ['max', 'léa']).planned!.map((r) => r.laps)).toEqual([3, 5])
})

test('otherwise_what_each_stint_expected_when_it_started', () => {
  const plan = planned({ 0: frozen('max', 4), 1: frozen('léa', 5) })
  const p = posterOf(record({ plan }), ['max', 'léa'])
  expect(p.planned!.map((r) => [r.driver, r.laps, r.color])).toEqual([['max', 4, '#123456'], ['léa', 5, p.done[1]!.color]])
  expect(p.done[0]!.color).toBe('#123456')
  // A part of a plan, or that of another race, is no plan.
  expect(posterOf(record({ plan: planned({ 1: frozen('léa', 5) }) }), ['max']).planned).toBeNull()
  expect(posterOf(record({ plan: planned({ 0: frozen('max', 4), 1: frozen('léa', 5) }, 'autre') }), ['max']).planned).toBeNull()
  expect(posterOf(record({ seal: seal({ opened: false }) }), ['max']).planned).toBeNull()
})

test('alone_the_driver_of_a_sealed_plan_is_known', () => {
  const p = posterOf(record({ seal: seal(), laps: laps.map((l) => ({ ...l, driver: 'max' })), stints: stints.map((s) => ({ ...s, driver: 'max' })) }), ['max'])
  expect(p.planned!.map((r) => r.driver)).toEqual(['max', 'max', 'max'])
})

test('a_race_not_finished_or_without_a_result_says_so', () => {
  const of = (finish_status: number) => posterOf(record({ result: { ...record().result!, finish_status } }), [])
  expect(of(2)).toMatchObject({ place: 'Abandon', where: 'en LMGT3, au tour 7' })
  expect(of(3)).toMatchObject({ place: 'Disqualifié' })
  expect(posterOf(record({ result: null }), [])).toMatchObject({ place: '7 tours', where: 'résultat non gardé', class: null })
  expect(posterOf(record({ result: { ...record().result!, class_position: null, position: null } }), [])).toMatchObject({ place: '7 tours', where: 'en LMGT3' })
})

test('coming_in_to_stop_for_good_is_no_stop', () => {
  // The lap in and the lap out of one stop.
  expect(posterOf(record({ laps: laps.map((l) => (l.lap === 4 ? { ...l, pit_lap: true, stationary_s: 50 } : l)) }), []).stops).toBe('1')
  expect(posterOf(record({ laps: laps.map((l) => (l.lap === 7 ? { ...l, pit_lap: true } : l)) }), []).stops).toBe('1')
})
