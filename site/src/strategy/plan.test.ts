import { boxThisLap, DEFAULT_PLAN, freezeStint, parsePlan, setDriverColor, setNote, setRace, setStint, stableJson } from './plan'

test('empty_plan_is_default', () => {
  expect(parsePlan({})).toEqual(DEFAULT_PLAN)
  expect(parsePlan(null)).toEqual(DEFAULT_PLAN)
  expect(parsePlan('texte')).toEqual(DEFAULT_PLAN)
  expect(DEFAULT_PLAN.race).toEqual({
    duration_h: 24, tank_l: 90, fuel_per_lap: 3.0, ve_per_lap: 0, pit_time_s: 60, drive_min_s: 0, drive_max_s: 0,
  })
})

test('garbage_fields_fall_back', () => {
  const p = parsePlan({
    schema: 1,
    race: { tank_l: 'x', duration_h: 6, pit_time_s: Infinity },
    stints: 3,
    drivers: { max: { color: '#fff' }, bad: 4 },
    notes: { 2: 'pluie', 3: 7 },
  })
  expect(p.race.tank_l).toBe(90)
  expect(p.race.duration_h).toBe(6)
  expect(p.race.pit_time_s).toBe(60)
  expect(p.stints).toEqual({})
  expect(p.drivers).toEqual({ max: { color: '#fff' } })
  expect(p.notes).toEqual({ 2: 'pluie' })
  const s = parsePlan({ stints: { 0: { driver: 'max', fuel: 'FULL', laps: 'douze', repaired: true }, 1: 'x' } }).stints
  expect(s).toEqual({ 0: { driver: 'max', fuel: 'FULL', repaired: true } })
})

test('edits_are_pure', () => {
  const p = parsePlan({})
  const frozen = JSON.stringify(p)
  const a = setRace(p, { tank_l: 100 })
  const b = setStint(a, 2, { driver: 'max', fuel: 40 })
  const c = setStint(b, 2, { tyres: 'WET' })
  const d = setDriverColor(c, 'max', '#123456')
  const e = setNote(d, 2, 'pluie')
  expect(JSON.stringify(p)).toBe(frozen)
  expect(a.race.tank_l).toBe(100)
  expect(c.stints['2']).toEqual({ driver: 'max', fuel: 40, tyres: 'WET' })
  expect(b.stints['2']).toEqual({ driver: 'max', fuel: 40 })
  expect(d.drivers.max).toEqual({ color: '#123456' })
  expect(e.notes['2']).toBe('pluie')
  expect(setNote(e, 2, '').notes).toEqual({})
})

test('stable_json_ignores_key_order', () => {
  expect(stableJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: null } })).toBe(stableJson({ a: { c: null, d: [1, { x: 1, y: 2 }] }, b: 1 }))
})

test('box_this_lap_ends_the_current_stint_now', () => {
  const base = setStint(DEFAULT_PLAN, 6, { tyres: '4', laps: 20 })
  const p = boxThisLap(base, { id: 6, startLap: 169 }, 181)
  expect(p.stints['6']).toEqual({ tyres: '4', laps: 13 })
})

const FROZEN = { driver: 'max', laps: 12, lapTime: 210.5, fuelPerLap: 3.1, vePerLap: 7.8, stopS: 62 }

test('frozen_stints_parsed_and_garbage_dropped', () => {
  const p = parsePlan({ frozen: { session: 'S1', stints: { 0: FROZEN, 1: { driver: 'lea', laps: 'x' }, 2: { ...FROZEN, stopS: null } } } })
  expect(p.frozen).toEqual({ session: 'S1', stints: { 0: FROZEN, 2: { ...FROZEN, stopS: null } } })
  expect(parsePlan({ frozen: 3 }).frozen).toEqual({ session: '', stints: {} })
})

test('freeze_stint_starts_over_on_a_new_session', () => {
  const p = freezeStint(DEFAULT_PLAN, 'S1', 0, FROZEN)
  expect(freezeStint(p, 'S1', 1, { ...FROZEN, driver: 'lea' }).frozen.stints).toEqual({ 0: FROZEN, 1: { ...FROZEN, driver: 'lea' } })
  expect(freezeStint(p, 'S2', 0, { ...FROZEN, laps: 9 }).frozen).toEqual({ session: 'S2', stints: { 0: { ...FROZEN, laps: 9 } } })
})
