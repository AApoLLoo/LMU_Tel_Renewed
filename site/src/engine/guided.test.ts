import type { SetupValue } from '../protocol'
import { changesOf, guide } from './guided'
import type { RunStats } from './runs'

const setup = (wing = 1, camber: [number, number] = [4, 4], fuel = 50): SetupValue[] => [
  { key: 'VM_REAR_WING', value: wing, min: 0, max: 9, text: `${wing} deg` }, { key: 'VM_FUEL_LEVEL', value: fuel, min: 0, max: 99, text: `${fuel} L` },
  { key: 'WM_CAMBER-W_FL', value: camber[0], min: 0, max: 9, text: `-${camber[0]}` }, { key: 'WM_CAMBER-W_FR', value: camber[1], min: 0, max: 9, text: `-${camber[1]}` },
]
const run = (firstLap: number, clean: number, s = setup(), medianS = 100): RunStats => ({
  session: 's', firstLap, lastLap: firstLap + clean, done: clean, clean, bestS: medianS, bestLap: firstLap + 1, medianS, spreadS: 0.1, fuelPerLap: null, vePerLap: null, wearPctPerLap: null, degS: null, age: null,
  run: { session_id: 's', first_lap: firstLap, vehicle: 'NMFS #59', class: 'GT3', compound: null, fuel_l: 50, wetness: 0, setup: s, left_s: null, name: '', note: '', test_id: null },
})
const start = { from: 10, after: 10 }

test('left_and_right_count_as_one', () => {
  expect(changesOf(setup(), setup(1, [6, 6], 90))).toEqual([{ label: 'Carrossage, avant', a: '-4', b: '-6' }])
  expect(changesOf(setup(), setup(1, [6, 5])).map((c) => c.label)).toEqual(['Carrossage, avant gauche', 'Carrossage, avant droit'])
  expect(changesOf(setup(), setup(1, [4, 5])).map((c) => c.label)).toEqual(['Carrossage, avant droit'])
  expect(changesOf(setup(), setup())).toEqual([])
})

test('first_five_clean_laps', () => {
  expect(guide([run(1, 8)], start, setup())).toEqual({ at: 'reference', laps: 0 })
  expect(guide([run(1, 8), run(10, 3)], start, setup())).toEqual({ at: 'reference', laps: 3 })
  // A run cut short does not count: the next one is the reference.
  expect(guide([run(10, 3), run(14, 5)], start, setup())).toMatchObject({ at: 'change', reference: { firstLap: 14 }, changes: [] })
})

test('then_one_setting_only', () => {
  const reference = run(10, 5)
  expect(guide([reference], start, setup(2))).toMatchObject({ at: 'change', changes: [{ label: 'Aileron arrière', a: '1 deg', b: '2 deg' }] })
  // Gone out with two: what the garage has now says what to put back.
  const two = run(16, 6, setup(2, [6, 6]))
  expect(guide([reference, two], start, setup(2))).toMatchObject({ at: 'change', changes: [{ label: 'Aileron arrière' }] })
  expect(guide([reference, two], start, [])).toMatchObject({ at: 'change', changes: [{ label: 'Aileron arrière' }, { label: 'Carrossage, avant' }] })
  // Gone out with none.
  expect(guide([reference, run(16, 6)], start, setup())).toMatchObject({ at: 'change', changes: [] })
})

test('then_the_same_laps_and_the_verdict', () => {
  const reference = run(10, 5)
  expect(guide([reference, run(16, 2, setup(2))], start, setup(2))).toMatchObject({ at: 'try', laps: 2, change: { label: 'Aileron arrière' } })
  expect(guide([reference, run(16, 5, setup(2), 99.5)], start, setup(2))).toMatchObject({ at: 'verdict', tried: { firstLap: 16 }, result: { verdict: 'b', deltaS: -0.5 } })
  // Taken back: the run judged is over, and the reference stays.
  expect(guide([reference, run(16, 5, setup(2))], { from: 10, after: 16 }, setup(2))).toMatchObject({ at: 'change', reference: { firstLap: 10 }, changes: [{ b: '2 deg' }] })
  // Kept: it is the reference now.
  expect(guide([reference, run(16, 5, setup(2))], { from: 16, after: 16 }, setup(2))).toMatchObject({ at: 'change', reference: { firstLap: 16 }, changes: [] })
})

test('a_setup_never_read_stops_the_test', () => {
  expect(guide([run(10, 5, [])], start, setup())).toEqual({ at: 'blind' })
  expect(guide([run(10, 5), run(16, 5, [])], start, setup())).toEqual({ at: 'blind' })
})
