import { demoSnapshot } from '../live/demo'
import type { Field, FieldHistory, FieldLap, FieldVehicle, SessionInfo } from '../protocol'
import { live } from '../test/paddock'
import { readDuel, rivalOf } from './duel'

const any = demoSnapshot(4500).field!
const car = (over: Partial<FieldVehicle>): FieldVehicle => ({
  ...any.vehicles[0]!, id: 1, is_player: false, driver: 'Léa', vehicle: 'Autre #1', class: 'LMGT3', laps: 30, laps_behind_leader: 0, gap_leader_s: 50, pit_stops: 0, stint_laps: 30,
  in_pits: false, in_garage: false, ...over,
})
const me = car({ id: 7, is_player: true, driver: 'Antoine', vehicle: 'Moi #7', gap_leader_s: 80 })
const max = car({ id: 5, driver: 'Max', vehicle: 'Vortex #5', gap_leader_s: 67.6 })
const field = (vehicles = [me, max], s: Partial<SessionInfo> = {}): Field => ({ session: { ...any.session, track: 'Le Mans', kind: 'race', remaining_s: 22320, ...s }, vehicles })
const lap = (v: FieldVehicle, n: number, time: number | null, pit = false): FieldLap => ({ vehicle_id: v.id, vehicle: v.vehicle, driver: v.driver, class: v.class, lap: n, lap_time: time, pit, sectors_s: [null, null, null], end_s: null })
const laps = (v: FieldVehicle, from: number, to: number, time: (n: number) => number | null) => Array.from({ length: to - from + 1 }, (_, i) => lap(v, from + i, time(from + i)))
const history = (l: FieldLap[], stops: FieldHistory['stops'] = []): FieldHistory => ({ laps: l, stops })

test('a_garage_in_my_race_is_found', () => {
  expect(rivalOf(live(), field())).toEqual({ v: max, sameClass: true })
  // The two PCs do not read the clock at the same moment.
  expect(rivalOf(live({ remaining_s: 22311 }), field())?.v).toBe(max)
})

test('the_same_track_is_not_the_same_race', () => {
  expect(rivalOf(live({ remaining_s: 22309 }), field())).toBeNull()
  expect(rivalOf(live({ track: 'Spa' }), field())).toBeNull()
  expect(rivalOf(live({ kind: 'practice' }), field())).toBeNull()
  expect(rivalOf(live({ driver: 'Zoé' }), field())).toBeNull()
  // Someone else of that name, in another class.
  expect(rivalOf(live({ class: 'LMP2' }), field())).toBeNull()
  // What is missing proves nothing.
  expect(rivalOf(live({ remaining_s: null }), field([me, max], { remaining_s: null }))).toBeNull()
  expect(rivalOf(live({ driver: '' }), field([me, { ...max, driver: '' }]))).toBeNull()
  expect(rivalOf(null, field())).toBeNull()
  expect(rivalOf(live(), null)).toBeNull()
  // My own name on their card is not a rival, and without a car of mine there is no race of mine.
  expect(rivalOf(live({ driver: 'Antoine' }), field())).toBeNull()
  expect(rivalOf(live(), field([max]))).toBeNull()
})

test('another_class_is_no_duel', () => {
  expect(rivalOf(live({ class: 'LMP2' }), field([me, { ...max, class: 'LMP2' }]))?.sameClass).toBe(false)
})

test('the_curve_goes_back_from_todays_gap', () => {
  // They gained 0.5 s on each of the last 4 laps.
  const d = readDuel(field(), history([...laps(me, 26, 30, () => 230), ...laps(max, 26, 30, (n) => (n > 26 ? 229.5 : 230))]), 5)!
  expect(d.gapS).toBeCloseTo(12.4)
  expect(d.lapsApart).toBe(0)
  expect(d.curve.map((p) => [p.lap, Number(p.gap.toFixed(1))])).toEqual([[25, 10.4], [26, 10.4], [27, 10.9], [28, 11.4], [29, 11.9], [30, 12.4]])
  // On its last five laps.
  expect(d.trend!.perLap).toBeCloseTo(0.5)
  // They just crossed the line, I did not yet: the last lap we both finished counts.
  const ahead = readDuel(field([me, { ...max, laps: 31 }]), history([...laps(me, 26, 30, () => 230), ...laps(max, 26, 31, () => 230)]), 5)!
  expect(ahead.curve.at(-1)!.lap).toBe(30)
})

test('the_curve_stops_at_an_unknown_lap', () => {
  const d = readDuel(field(), history([...laps(me, 20, 30, (n) => (n === 27 ? null : 230)), ...laps(max, 20, 30, () => 230)]), 5)!
  expect(d.curve.map((p) => p.lap)).toEqual([27, 28, 29, 30])
  const none = readDuel(field(), history([]), 5)!
  expect([none.curve.map((p) => p.lap), none.trend]).toEqual([[30], null])
})

test('a_stop_is_not_a_pace', () => {
  // They stopped on lap 27: what is lost there says nothing of who catches whom.
  const theirs = laps(max, 24, 30, () => 230).map((l) => (l.lap === 27 ? { ...l, lap_time: 300, pit: true } : l))
  const d = readDuel(field(), history([...laps(me, 24, 30, () => 230.2), ...theirs]), 5)!
  expect(d.trend!.perLap).toBeCloseTo(0.2)
  const recent = theirs.map((l) => ({ ...l, pit: l.lap === 29 }))
  expect(readDuel(field(), history([...laps(me, 24, 30, () => 230.2), ...recent]), 5)!.trend).toBeNull()
})

test('a_lap_apart_has_no_gap', () => {
  const h = history([...laps(me, 26, 30, () => 230), ...laps(max, 26, 31, () => 229)])
  const d = readDuel(field([{ ...me, laps_behind_leader: 1 }, max]), h, 5)!
  expect([d.gapS, d.lapsApart, d.curve, d.trend]).toEqual([null, 1, [], null])
  expect(readDuel(field([me, { ...max, laps_behind_leader: 2 }]), h, 5)!.lapsApart).toBe(-2)
  for (const unknown of [{ gap_leader_s: null }, { laps_behind_leader: null }]) {
    const u = readDuel(field([me, { ...max, ...unknown }]), h, 5)!
    expect([u.gapS, u.lapsApart, u.curve]).toEqual([null, 0, []])
  }
})

test('too_few_laps_wait', () => {
  const d = readDuel(field(), history([...laps(me, 29, 30, () => 230), lap(max, 28, 250, true), ...laps(max, 29, 30, () => 229)]), 5)!
  expect([d.me.paceS, d.them.paceS]).toEqual([null, null])
  // The median of the last five without a stop.
  const more = [...laps(max, 20, 23, () => 100), ...[229, 235, 231].map((t, i) => lap(max, 24 + i, t)), lap(max, 27, 300, true), lap(max, 28, null), lap(max, 29, 230), lap(max, 30, 232)]
  expect(readDuel(field(), history(more), 5)!.them.paceS).toBe(231)
})

test('the_stops_are_counted_with_their_time', () => {
  const stop = (n: number, from: number | null, to: number | null) => ({ vehicle_id: 5, vehicle: 'Vortex #5', lap: n, pit_in_s: from, pit_out_s: to })
  const h = history([...laps(max, 1, 30, () => 230)], [stop(10, 100, 162.5), stop(20, null, null)])
  const d = readDuel(field([me, { ...max, pit_stops: 2, stint_laps: 10 }]), h, 5)!
  expect(d.them.stops).toEqual([{ lap: 10, seconds: 62.5 }, { lap: 20, seconds: null }])
  expect([d.them.sinceStop, d.them.next]).toEqual([10, { lap: 31, confidence: 'high' }])
  // Mine is guessed on what the class does.
  expect([d.me.stops, d.me.next]).toEqual([[], { lap: 31, confidence: 'low' }])
})

test('a_rival_who_left_is_no_longer_read', () => {
  expect(readDuel(field([me]), history([]), 5)).toBeNull()
  expect(readDuel(field([max]), history([]), 5)).toBeNull()
})
