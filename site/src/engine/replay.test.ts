import type { FieldLap, FieldStop, LapRecord, RaceRecord } from '../protocol'
import { demoCircuit, demoRaces, demoSnapshot } from '../live/demo'
import { judged, momentsOf, replay, type Replay } from './replay'

/** `times`: each lap's; null for a deleted one. Dated unless told otherwise. */
function car(id: number, times: (number | null)[], o: { cls?: string; from?: number; pit?: number[]; dated?: (lap: number) => boolean; real?: number } = {}): FieldLap[] {
  let at = o.from ?? 60
  return times.map((t, i) => {
    at += t ?? o.real ?? 100
    const lap = i + 1
    return { vehicle_id: id, vehicle: `Auto ${id}`, driver: `Pilote ${id}`, class: o.cls ?? 'GT3', lap, lap_time: t, pit: o.pit?.includes(lap) ?? false, sectors_s: [null, null, null], end_s: (o.dated ?? (() => true))(lap) ? at : null }
  })
}
const own = (lap: number, o: Partial<LapRecord> = {}): LapRecord => ({
  session_id: 's', lap, driver: 'max', lap_time: 100, fuel_used: null, ve_used: null, invalidated: false, pit_lap: false, sectors_s: [null, null, null], tyre_wear: [null, null, null, null], stationary_s: null, ...o,
})
const race = (laps: FieldLap[], o: Partial<RaceRecord> = {}, stops: FieldStop[] = []): RaceRecord => ({
  session: { session_id: 's', kind: 'race', track: 'Circuit', started_at_ms: 0 }, laps: [], stints: [], field: { laps, stops }, cautions: [], plan: null, seal: null,
  result: { finish_status: 1, position: 1, class_position: 1, cars: 2, class_cars: 2, laps: 3, vehicle_id: 1, vehicle: 'Auto 1', class: 'GT3', ended_at_ms: 0 }, ...o,
})
const at = (r: Replay | null, t: number) => r!.at(t).vehicles
const of = (r: Replay | null, t: number, id: number) => at(r, t).find((v) => v.id === id)!
const hundred = (n: number) => Array<number>(n).fill(100)

test('places_and_gaps_are_those_of_the_line', () => {
  const r = replay(race([...car(1, [100, 100, 100]), ...car(2, [102, 99, 98])]))
  expect([r!.from, r!.to]).toEqual([60, 360])
  // After two laps, 1 s apart.
  expect(at(r, 262).map((v) => [v.id, v.position, v.laps])).toEqual([[1, 1, 2], [2, 2, 2]])
  expect(of(r, 262, 2).gap_leader_s).toBeCloseTo(1, 1)
  expect(of(r, 262, 2)).toMatchObject({ last_lap_s: 99, best_lap_s: 99, laps_behind_leader: 0, is_player: false, driver: 'Pilote 2' })
  expect(of(r, 262, 1).is_player).toBe(true)
  // The second one wins on the line.
  expect(at(r, 360).map((v) => v.id)).toEqual([2, 1])
})

test('between_two_lines_a_car_runs_evenly', () => {
  const r = replay(race([...car(1, [100, 80]), ...car(2, [100, 100])]), { points: [{ x: 0, z: 0, d: 0 }, { x: 100, z: 0, d: 1000 }], pit: [], sectors: null })
  expect(of(r, 60 + 140, 1)).toMatchObject({ laps: 1, lap_distance_m: 500, x: 50, z: 0 })
  expect(r!.at(60 + 140).session).toMatchObject({ track: 'Circuit', elapsed_s: 200, track_length_m: 1000, game_phase: 5 })
})

test('a_car_waits_where_it_stopped', () => {
  // Lap 2 is 160 s with 60 s in the pits right after the line.
  const stop = { vehicle_id: 2, vehicle: 'Auto 2', lap: 1, pit_in_s: 160, pit_out_s: 220 }
  const r = replay(race([...car(1, [100, 100]), ...car(2, [100, 160])], {}, [stop]), { points: [{ x: 0, z: 0, d: 0 }, { x: 0, z: 0, d: 1000 }], pit: [], sectors: null })
  expect(of(r, 190, 2)).toMatchObject({ in_pits: true, lap_distance_m: 0 })
  expect(of(r, 230, 2)).toMatchObject({ in_pits: false, lap_distance_m: expect.closeTo(100, 5), pit_stops: 1, stint_laps: 0 })
  expect(of(r, 190, 2).gap_leader_s).toBeCloseTo(30, 5)
})

test('an_undated_lap_goes_between_the_dated_ones', () => {
  // Laps 2 and 3 together took 200 s; lap 2 was deleted, lap 3 is known.
  const r = replay(race([...car(1, [100, null, 100, 100], { dated: (l) => l !== 2 }), ...car(2, hundred(4))]))
  expect(of(r, 259, 1).laps).toBe(1)
  expect(of(r, 261, 1).laps).toBe(2)
  // Neither time nor place is made up for that lap.
  expect(of(r, 261, 1).last_lap_s).toBeNull()
})

test('laps_nobody_saw_leave_no_hole', () => {
  const r = replay(race([...car(1, hundred(5)).filter((l) => l.lap !== 3 && l.lap !== 4), ...car(2, hundred(5))]))
  expect([259, 261, 361, 461].map((t) => of(r, t, 1).laps)).toEqual([1, 2, 3, 4])
})

test('a_race_kept_without_the_time_of_its_laps_is_not_made_up', () => {
  expect(replay(race([...car(1, hundred(5), { dated: () => false }), ...car(2, hundred(5), { dated: () => false })]))).toBeNull()
  // Most of our laps came from the game's memory, once the app was opened.
  expect(replay(race([...car(1, hundred(6), { dated: (l) => l > 4 }), ...car(2, hundred(6))]))).toBeNull()
  expect(replay(race(car(2, hundred(5))))).toBeNull()
})

test('our_car_is_found_by_its_laps_without_a_result', () => {
  const laps = [own(1, { lap_time: 101 }), own(2, { lap_time: 102 }), own(3, { lap_time: 103 })]
  // The game counts the lap from the grid, which we call 0.
  const r = replay(race([...car(1, [100, 100, 100, 100]), ...car(7, [120, 101, 102, 103])], { result: null, laps }))
  expect(of(r, 100, 7).is_player).toBe(true)
  expect(r!.shift).toBe(1)
})

test('a_car_that_stopped_for_good_goes_down_and_off_the_map', () => {
  const r = replay(race([...car(1, hundred(8)), ...car(2, [99, 99]), ...car(3, [...hundred(7), 105])]), { points: [{ x: 5, z: 5, d: 0 }, { x: 5, z: 5, d: 1000 }], pit: [], sectors: null })
  expect(at(r, 150).map((v) => v.id)).toEqual([2, 1, 3])
  expect(of(r, 860, 2)).toMatchObject({ position: 3, finish_status: 2, x: null, laps: 2 })
  expect(of(r, 865, 1)).toMatchObject({ position: 1, finish_status: 1, x: null })
  // Still in its lap at the flag.
  expect(of(r, 861, 3)).toMatchObject({ finish_status: 0, x: 5 })
})

test('classes_and_cautions', () => {
  const r = replay(race([...car(1, hundred(3)), ...car(2, [90, 90, 90], { cls: 'HY' }), ...car(3, [101, 101, 101])], { cautions: [{ from_s: 200, to_s: 250 }, { from_s: 300, to_s: null }] }))
  expect(of(r, 300, 3)).toMatchObject({ position: 3, class_position: 2 })
  expect([199, 200, 250, 310].map((t) => r!.at(t).session.game_phase)).toEqual([5, 6, 5, 6])
})

test('where_the_race_was_decided', () => {
  // 2 leads until our stop of lap 4 puts 3 ahead; 2 loses the place on its own stop, lap 6.
  const us = car(1, [100, 100, 100, 130, 100, 100, 100, 100], { pit: [4] })
  const two = car(2, [99, 99, 99, 99, 99, 170, 99, 99], { pit: [6] })
  const three = car(3, [101, 101, 101, 101, 101, 101, 101, 101])
  const j = judged(replay(race([...us, ...two, ...three]))!)
  expect(j.map((x) => [x.driver, x.place])).toEqual([['Pilote 3', 1], ['Pilote 2', 3]])
  expect(j[0]!.turn).toMatchObject({ lap: 4, won: false, why: 'ours' })
  expect(j[1]!.turn).toMatchObject({ lap: 6, won: true, why: 'theirs' })
  // Lap after lap, > 0: they are ahead.
  expect(j[1]!.gaps.map((g) => Math.round(g.gap))).toEqual([1, 2, 3, 34, 35, -35, -34, -33])
})

test('a_place_won_on_the_track_and_one_never_lost', () => {
  const j = judged(replay(race([...car(1, [102, 100, 98]), ...car(2, [100, 100, 101]), ...car(3, [103, 103, 103])]))!)
  expect(j.find((x) => x.driver === 'Pilote 2')!.turn).toMatchObject({ lap: 3, won: true, why: 'track' })
  expect(j.find((x) => x.driver === 'Pilote 3')!.turn).toBeNull()
})

test('a_rival_who_never_came_back_gave_the_place', () => {
  const j = judged(replay(race([...car(1, hundred(6)), ...car(2, [99, 99, 99])]))!)
  expect(j[0]!.turn).toMatchObject({ lap: 3, won: true, why: 'out' })
})

test('the_key_moments_say_when_to_look', () => {
  const laps = [own(1), own(2, { pit_lap: true, stationary_s: 40 }), own(3, { driver: 'lea', lap_time: 99 })]
  const r = replay(race([...car(1, [110, 100, 100, 99], { pit: [3] }), ...car(2, [105, 104, 103, 90])], { laps, cautions: [{ from_s: 180, to_s: 200 }] }))!
  expect(r.shift).toBe(1)
  expect(momentsOf(r).map((m) => [m.kind, m.lap, m.at_s, m.title])).toEqual([
    ['caution', 1, 180, 'Neutralisation'],
    ['stop', 2, 370, 'max passe le volant à lea'],
    ['turn', 3, 469, 'Place perdue face à Pilote 2'],
    ['best', 3, 469, 'Meilleur tour, 1:39.000'],
  ])
})

test('a_whole_race_comes_out_as_it_was_run', async () => {
  const races = demoRaces()
  const [session] = await races.season()
  const r = replay(await races.load(session!.session_id), demoCircuit())!
  for (const t of [1000, 5000, 12_000, 21_000]) {
    const [then, now] = [demoSnapshot(t).field!.vehicles, r.at(t).vehicles]
    expect(now).toHaveLength(then.length)
    for (const v of now) {
      const was = then.find((o) => o.id === v.id)!
      expect(v.laps).toBe(was.laps)
      // Two cars side by side may be told the wrong way round until the line.
      expect(Math.abs(v.class_position! - was.class_position!)).toBeLessThan(2)
      // The demo's cars go through the pits (the last 5 % of a lap) without slowing; the replay stops them there.
      expect(Math.abs(v.lap_distance_m! - was.lap_distance_m!)).toBeLessThan(0.055 * 5400)
    }
  }
  const us = r.at(r.to).vehicles.find((v) => v.is_player)!
  expect([us.position, us.class_position, us.laps]).toEqual([session!.result!.position, session!.result!.class_position, session!.result!.laps])
  const rivals = judged(r)
  expect(rivals.length).toBeGreaterThan(1)
  for (const v of rivals) expect(v.gaps.length).toBeGreaterThan(200)
})
