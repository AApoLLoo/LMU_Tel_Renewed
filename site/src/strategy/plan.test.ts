import { addScenario, boxThisLap, DEFAULT_PLAN, editScenario, followScenario, loadStrategy, nudgeLaps, removeScenario, freezeStint, parsePlan, setAway, setDriverColor, setNote, setRace, setStint, stableJson } from './plan'

test('empty_plan_is_default', () => {
  expect(parsePlan({})).toEqual(DEFAULT_PLAN)
  expect(parsePlan(null)).toEqual(DEFAULT_PLAN)
  expect(parsePlan('texte')).toEqual(DEFAULT_PLAN)
  expect(DEFAULT_PLAN.race).toEqual({
    duration_h: 24, tank_l: 90, fuel_per_lap: 3.0, ve_per_lap: 0, pit_time_s: 60, drive_min_s: 0, drive_max_s: 0,
    lap_time_s: 210, tyre_deg_s: 0.05, lane_s: 28, save_cost_s: 0.1, start_tod_s: 57600,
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
  const p = boxThisLap(base, { id: 6, ranLaps: 12 })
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

test('nudge_counts_the_laps_already_run', () => {
  expect(nudgeLaps(DEFAULT_PLAN, { id: 3, ranLaps: 8, lapsCount: 4 }, 1).stints['3']).toEqual({ laps: 13 })
  expect(nudgeLaps(DEFAULT_PLAN, { id: 3, ranLaps: 8, lapsCount: 1 }, -1).stints['3']).toEqual({ laps: 9 }) // not below the lap being driven
  expect(nudgeLaps(DEFAULT_PLAN, { id: 4, ranLaps: 0, lapsCount: 1 }, -1).stints['4']).toEqual({ laps: 1 })
})

const SC = { id: 'a', name: 'Doubles relais', stints: { 3: { driver: 'lea', laps: 10 } }, save_pct: 2 }

test('scenarios_parsed_and_garbage_dropped', () => {
  const p = parsePlan({ scenarios: [SC, 4, { id: 'b' }, { id: 'c', name: 'C', stints: { 1: { tyres: '0' } }, save_pct: 'x' }, { ...SC }], target: { fuel_per_lap: 3, ve_per_lap: 7 } })
  expect(p.scenarios).toEqual([SC, { id: 'c', name: 'C', stints: { 1: { tyres: '0' } }, save_pct: 0 }]) // same id twice: the first stays
  expect(p.target).toEqual({ fuel_per_lap: 3, ve_per_lap: 7 })
  expect(parsePlan({ scenarios: 'x', target: { fuel_per_lap: 'x' } })).toMatchObject({ scenarios: [], target: null })
})

test('scenario_added_edited_removed', () => {
  const p = addScenario(DEFAULT_PLAN, SC)
  expect(editScenario(p, 'a', { name: 'B' }).scenarios[0]).toEqual({ ...SC, name: 'B' })
  expect(editScenario(p, 'zz', { name: 'B' })).toEqual(p) // deleted by someone else meanwhile
  expect(removeScenario(p, 'a').scenarios).toEqual([])
  let full = DEFAULT_PLAN
  for (let i = 0; i < 9; i++) full = addScenario(full, { ...SC, id: String(i) })
  expect(full.scenarios).toHaveLength(6)
})

test('following_a_scenario_rewrites_the_coming_stints_only', () => {
  const base = { ...DEFAULT_PLAN, stints: { 1: { driver: 'max', laps: 12 }, 2: { driver: 'max', tyres: '2', laps: 11 }, 3: { driver: 'zoe' }, 9: { laps: 4 } } }
  const sc = { ...SC, stints: { 1: { driver: 'lea', laps: 3 }, 2: { driver: 'lea', laps: 9 }, 3: { driver: 'lea', laps: 10 } } }
  const target = { fuel_per_lap: 2.9, ve_per_lap: 7.4 }
  const p = followScenario(base, sc, 2, target)
  // Stint 1 is run; stint 2 is on track: its driver and tyres are facts, only its end moves.
  expect(p.stints).toEqual({ 1: { driver: 'max', laps: 12 }, 2: { driver: 'max', tyres: '2', laps: 9 }, 3: { driver: 'lea', laps: 10 } })
  expect(p.target).toEqual(target)
  // Before the race every stint is still to come.
  expect(followScenario(base, sc, null, null).stints).toEqual(sc.stints)
})

test('old_plan_without_measured_still_reads', () => {
  expect(parsePlan({ race: { duration_h: 6 } })).toMatchObject({ race: { duration_h: 6 }, measured: null })
  const measured = { track: 'Spa', vehicle: 'NMFS #59', laps: 23, lap_time_s: 138.2, tyre_deg_s: null, fuel_per_lap: 3.1, ve_per_lap: 0 }
  expect(parsePlan(JSON.parse(JSON.stringify({ measured }))).measured).toEqual(measured)
  expect(parsePlan({ measured: { ...measured, tyre_deg_s: 0.05 } }).measured?.tyre_deg_s).toBe(0.05)
  for (const bad of [{ ...measured, lap_time_s: 0 }, { ...measured, fuel_per_lap: '3' }, { ...measured, track: 1 }, 'x']) expect(parsePlan({ measured: bad }).measured).toBeNull()
})

const KEPT = parsePlan({
  race: { duration_h: 6, tank_l: 75 },
  drivers: { max: { color: '#111111' } },
  stints: { 0: { driver: 'max', laps: 30 }, 1: { driver: 'pilote', tyres: '2', fuel: 60 }, 2: { driver: 'max', laps: 25 }, 3: { tyres: '0' } },
  notes: { 1: 'pluie', 3: 'nuit' },
  frozen: { session: 'ailleurs', stints: { 0: FROZEN } },
  scenarios: [{ id: 'v', name: 'Variante 1', stints: { 1: { driver: 'pilote', laps: 20 } }, save_pct: 2 }],
  target: { fuel_per_lap: 2.8, ve_per_lap: 0 },
  measured: { track: 'Monza', vehicle: '', laps: 12, lap_time_s: 108, tyre_deg_s: null, fuel_per_lap: 2.9, ve_per_lap: 0 },
})
const NOW = parsePlan({
  race: { duration_h: 24 },
  drivers: { max: { color: '#222222' } },
  stints: { 0: { driver: 'lea', laps: 31 }, 1: { driver: 'lea', tyres: '4', laps: 28 }, 2: { driver: 'lea' }, 5: { laps: 9 } },
  notes: { 0: 'départ', 2: 'à revoir' },
  frozen: { session: 'ici', stints: { 0: FROZEN } },
})

test('a_saved_strategy_replaces_the_one_on_screen', () => {
  const p = loadStrategy(NOW, KEPT, null, ['max', 'lea'])
  expect([p.race, p.notes, p.target, p.measured]).toEqual([KEPT.race, KEPT.notes, KEPT.target, KEPT.measured])
  // 'pilote' drives alone, not with this team.
  expect(p.stints).toEqual({ 0: { driver: 'max', laps: 30 }, 1: { tyres: '2', fuel: 60 }, 2: { driver: 'max', laps: 25 }, 3: { tyres: '0' } })
  expect(p.scenarios).toEqual([{ id: 'v', name: 'Variante 1', stints: { 1: { laps: 20 } }, save_pct: 2 }])
  // Of the race on screen.
  expect([p.drivers, p.frozen]).toEqual([NOW.drivers, NOW.frozen])
})

test('during_a_race_only_what_comes_is_loaded', () => {
  const p = loadStrategy(NOW, KEPT, 1, ['max', 'lea'])
  expect(p.stints).toEqual({ 0: { driver: 'lea', laps: 31 }, 1: { driver: 'lea', tyres: '4' }, 2: { driver: 'max', laps: 25 }, 3: { tyres: '0' } })
  expect(p.notes).toEqual({ 0: 'départ', 3: 'nuit' })
  expect([p.race, p.measured, p.frozen]).toEqual([NOW.race, NOW.measured, NOW.frozen])
  expect([p.target, p.scenarios.length]).toEqual([KEPT.target, 1])
})

test('absences_are_read_changed_and_never_taken_from_a_saved_strategy', () => {
  const p = parsePlan({ away: { max: [[60, 300], [5], 'x', [-1, 20], [10, 1440]], lea: 'x' }, start_at_ms: 1000, stints: { 0: { laps: 5, wet: true }, 1: { laps: 5, wet: 'x' } } })
  expect(p.away.max).toEqual([[60, 300]])
  expect(p.away.lea ?? []).toEqual([])
  expect([p.start_at_ms, p.stints['0']!.wet, p.stints['1']!.wet]).toEqual([1000, true, undefined])
  expect(parsePlan({ start_at_ms: 'x' }).start_at_ms).toBeNull()

  const more = setAway(p, 'tom', [[0, 60]])
  expect([more.away.max, more.away.tom, p.away.tom]).toEqual([[[60, 300]], [[0, 60]], undefined])
  expect('tom' in setAway(more, 'tom', []).away).toBe(false)

  // Who is absent, and when we start, belong to this race, not to the strategy that comes.
  const loaded = loadStrategy(p, parsePlan({ away: { max: [[1, 2]] }, start_at_ms: 5 }), null, ['max'])
  expect([loaded.away.max, loaded.start_at_ms]).toEqual([[[60, 300]], 1000])
})
