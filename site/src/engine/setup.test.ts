import type { SetupValue } from '../protocol'
import { setupDiff } from './setup'

const s = (key: string, value: number, text: string): SetupValue => ({ key, value, min: 0, max: 200, text })
const base = [s('VM_FUEL_LEVEL', 85, '0.86'), s('VM_REAR_WING', 1, '6.0 deg'), s('VM_BRAKE_BALANCE', 26, '50.5:49.5'), s('WM_SPRING-W_FL', 3, '4'), s('WM_SPRING-W_RR', 1, '2'), s('VM_TORQUE_SPLIT', 0, 'RWD')]
const change = (...changes: SetupValue[]) => base.map((x) => changes.find((c) => c.key === x.key) ?? x)

test('diff_lists_only_changes', () => {
  expect(setupDiff(base, change())).toEqual([])
  expect(setupDiff(base, change(s('VM_REAR_WING', 2, '7.0 deg'), s('WM_SPRING-W_RR', 2, '3'), s('VM_TORQUE_SPLIT', 1, 'AWD')))).toEqual([
    { key: 'VM_REAR_WING', label: 'Aileron arrière', a: '6.0 deg', b: '7.0 deg' },
    { key: 'WM_SPRING-W_RR', label: 'Ressort, arrière droit', a: '2', b: '3' },
    // Unknown here: the game's own name.
    { key: 'VM_TORQUE_SPLIT', label: 'Torque split', a: 'RWD', b: 'AWD' },
  ])
})

test('the_game_in_another_language_changes_nothing', () => {
  expect(setupDiff([s('VM_TRACTION_CONTROL', 0, 'Disponible')], [s('VM_TRACTION_CONTROL', 0, 'Available')])).toEqual([])
})

test('fuel_level_is_not_a_setup_change', () => {
  // Fuel, energy, stops and tyres are chosen for a run, whatever the setup.
  const chosen = ['VM_FUEL_LEVEL', 'VM_FUEL_CAPACITY', 'VM_VIRTUAL_ENERGY', 'VM_NUM_PITSTOPS', 'VM_PITSTOP_1', 'VM_FRONT_TIRE_COMPOUND', 'WM_COMPOUND-W_FL']
  expect(setupDiff(chosen.map((k) => s(k, 1, 'x')), chosen.map((k) => s(k, 2, 'y')))).toEqual([])
})

test('a_setting_only_one_run_has_is_not_a_change', () => {
  expect(setupDiff([...base, s('VM_REV_LIMITER', 0, '7,200')], base)).toEqual([])
  expect(setupDiff(base, [...base, s('VM_REV_LIMITER', 0, '7,200')])).toEqual([])
})
