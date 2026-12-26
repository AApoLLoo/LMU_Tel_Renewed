import type { DrivenRun, GameSetup, SetupValue } from '../protocol'
import { library, runLike, textsOf } from './library'

const KEYS = Array.from({ length: 12 }, (_, i) => `VM_SETTING_${i}`)
/** Twelve settings at notch 5 of 10, but for `over`. */
const setup = (over: Record<string, number> = {}, text = (v: number) => `${v} mm`): SetupValue[] =>
  [...KEYS, 'VM_FUEL_LEVEL'].map((key) => { const value = over[key] ?? 5; return { key, value, min: 0, max: 10, text: text(value) } })
const run = (over: Partial<DrivenRun> = {}): DrivenRun => ({
  session_id: 's', track: 'Spa', kind: 'practice', at_ms: 1000, driver: 'max', laps_s: [139, 138, 140], first_lap: 0, vehicle: 'NMFS #59', class: 'GT3',
  compound: null, fuel_l: null, wetness: 0, setup: setup(), left_s: null, name: '', note: '', test_id: null, ...over,
})
const file = (name: string, over: Record<string, number> = {}, text?: (v: number) => string): GameSetup => ({
  id: `Spa/${name}.svm`, track: 'Spa', name, car: 'Marque_X GT3', notches: setup(over, text).map(({ key, value, text: t }) => ({ key, value, text: t })),
})

test('the_same_settings_are_one_setup', () => {
  const list = library([
    run(), run({ at_ms: 5000, vehicle: 'NMFS #7', laps_s: [137, 180], name: 'Course', setup: setup({ VM_FUEL_LEVEL: 9 }) }),
    run({ setup: setup({ VM_SETTING_3: 6 }), laps_s: [136.5] }),
    run({ track: 'Monza' }), run({ wetness: 0.4, laps_s: [150] }), run({ vehicle: 'Autre #59', laps_s: [141] }),
    // Nothing is known of these.
    run({ setup: [] }), run({ setup: setup({ VM_SETTING_3: 7 }), laps_s: [] }),
  ], [])
  expect(list.map((s) => [s.track, s.car, s.weather, s.bestS, s.laps, s.name])).toEqual([
    ['Spa', 'NMFS', 'dry', 136.5, 1, null], ['Spa', 'NMFS', 'dry', 137, 4, 'Course'], ['Monza', 'NMFS', 'dry', 138, 3, null],
    ['Spa', 'Autre', 'dry', 141, 1, null], ['Spa', 'NMFS', 'wet', 150, 1, null],
  ])
  // The lap at 180 was held up.
  expect(list[1]).toMatchObject({ medianS: 138.5, at_ms: 5000 })
  expect(new Set(list.map((s) => s.id)).size).toBe(5)
})

test('a_setup_takes_the_name_of_its_file', () => {
  const files = [file('Quali', { VM_SETTING_3: 6 }), file('Base', { VM_FUEL_LEVEL: 1 })]
  expect(library([run({ name: 'Course' })], files)[0]).toMatchObject({ name: 'Base', file: { id: 'Spa/Base.svm' } })
  expect(library([run({ setup: setup({ VM_SETTING_3: 4 }) })], files)[0]).toMatchObject({ name: null, file: null })
  // Of another car, with two settings by the same name.
  expect(library([run()], [{ ...file('Autre'), notches: file('Autre').notches.slice(0, 2) }])[0]!.file).toBeNull()
})

test('the_ranges_come_from_a_run_with_the_same_car', () => {
  const far = run({ setup: setup({ VM_SETTING_0: 2, VM_SETTING_1: 2 }) })
  const near = run({ first_lap: 9, setup: setup({ VM_SETTING_0: 2 }) })
  expect(runLike(file('Base'), [far, near])).toBe(near)
  expect(runLike(file('Base'), [])).toBeNull()
  // The same notches read otherwise: another car.
  expect(runLike(file('Base', {}, (v) => `${v} deg`), [near])).toBeNull()
  // A notch this car cannot have.
  expect(runLike(file('Base', { VM_SETTING_11: 12 }), [near])).toBeNull()
  // Too little in common to tell.
  expect(runLike({ ...file('Base'), notches: file('Base').notches.slice(0, 5) }, [near])).toBeNull()
  // A few texts may differ: the game's language, a rounding.
  expect(runLike({ ...file('Base'), notches: file('Base').notches.map((n, i) => (i < 3 ? { ...n, text: 'N/A' } : n)) }, [near])).toBe(near)
})

test('a_notch_never_seen_has_no_text', () => {
  const base = file('Base')
  const seen = textsOf(base, [base, file('Haut', { VM_SETTING_0: 8 }), { ...file('Autre', { VM_SETTING_0: 9 }), car: 'Marque_Y GT3' }, file('Fait ici', { VM_SETTING_0: 1 }, (v) => String(v))],
    [run({ setup: setup({ VM_SETTING_0: 2 }) }), run({ vehicle: 'Autre #1', setup: setup({ VM_SETTING_0: 3 }, (v) => `${v} deg`) })])
  expect([5, 8, 2, 9, 1, 3].map((v) => seen.get(`VM_SETTING_0=${v}`))).toEqual(['5 mm', '8 mm', '2 mm', undefined, undefined, undefined])
})
