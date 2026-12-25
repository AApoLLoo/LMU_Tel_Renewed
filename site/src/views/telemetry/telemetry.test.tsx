import { act, render, screen, within } from '@testing-library/react'
import { Profiler } from 'react'
import { DashboardContext, type DashboardValue } from '../../dashboard/context'
import { demoSnapshot } from '../../live/demo'
import { createLiveStore } from '../../live/store'
import type { Snapshot } from '../../protocol'
import TelemetryView from '../analysis/CarTelemetry'

function setup(over: Partial<Snapshot> = {}) {
  const store = createLiveStore()
  const snap = { ...demoSnapshot(4500), ...over }
  store.apply({ t: 'snapshot', ...snap }, 0)
  const value: DashboardValue = { store, team: { id: 'demo', role: 'leader' }, members: [], editStrategy: () => {} }
  let renders = 0
  render(
    <DashboardContext.Provider value={value}>
      <Profiler id="t" onRender={() => renders++}><TelemetryView /></Profiler>
    </DashboardContext.Provider>,
  )
  return { store, snap, renders: () => renders }
}

test('renders_car_values_with_units', () => {
  const { snap } = setup()
  const car = snap.car!
  expect(screen.getByText(`${Math.round(car.speed_kmh!)} km/h`)).toBeTruthy()
  expect(screen.getByTestId('gear').textContent).toBe(String(car.gear))
  const fl = screen.getByTestId('tyre-0')
  expect(within(fl).getByText('172 kPa')).toBeTruthy()
  expect(within(fl).getByText('92 °C')).toBeTruthy()
  expect(within(fl).getByText(`${Math.round(car.tyres.wear[0]! * 100)} %`)).toBeTruthy()
  expect(within(fl).getByText('MEDIUM')).toBeTruthy()
  expect(screen.getByText(`${car.fuel_l!.toFixed(1)} L`)).toBeTruthy()
  expect(screen.getByText('102 °C')).toBeTruthy()
  expect(document.body.textContent).not.toMatch(/NaN|undefined/)
})

test('no_car_shows_waiting', () => {
  setup({ car: null })
  expect(screen.getByText(/en attente des données de la voiture/)).toBeTruthy()
  expect(document.body.textContent).not.toMatch(/NaN|undefined/)
})

test('brake_wear_in_percent', () => {
  setup()
  const fl = screen.getByTestId('tyre-0')
  expect(within(fl).getByText('92 %')).toBeTruthy()
  expect(within(screen.getByTestId('tyre-3')).getByText('95 %')).toBeTruthy()
})

test('telemetry_rerenders_on_car_only', () => {
  const { store, renders } = setup()
  const before = renders()
  act(() => store.apply({ t: 'field', ...demoSnapshot(4510).field! }, 1))
  act(() => store.apply({ t: 'env', ...demoSnapshot(4510).env! }, 1))
  expect(renders()).toBe(before)
  act(() => store.apply({ t: 'car', ...demoSnapshot(4510).car! }, 1))
  expect(renders()).toBe(before + 1)
})

test('telemetry_shows_regen_and_soc', () => {
  const car = { ...demoSnapshot(4500).car! }
  car.hybrid = { ...car.hybrid, regen_kw: 120, soc: 0.55, lift_and_coast: 40 }
  setup({ car })
  expect(screen.getByText('120 kW')).toBeTruthy()
  expect(screen.getByText('55 %')).toBeTruthy()
  expect(screen.getByText('40 %')).toBeTruthy()
})

test('tyre_judged_on_its_carcass_against_the_ideal_of_the_car', () => {
  const car = { ...demoSnapshot(4500).car! }
  // GT3 at Monza: on a straight the surface is far below the ideal while the tyre itself is in its window.
  car.tyres = { ...car.tyres, surface_c: [58, 58, 58, 58], carcass_c: [89, 73, 104, 95], optimal_c: [92, 92, 92, null] }
  setup({ car })
  const tyre = (i: number) => within(screen.getByTestId(`tyre-${i}`))
  expect(tyre(0).getByText('89 °C').className).toContain('text-pos')
  expect(tyre(0).getByText('92 °C')).toBeTruthy()
  expect(tyre(0).getByText('58 °C').className).not.toMatch(/text-(pos|neg|rain)/)
  expect(tyre(1).getByText('73 °C').className).toContain('text-rain')
  expect(tyre(2).getByText('104 °C').className).toContain('text-neg')
  // No ideal from the game: no verdict.
  expect(tyre(3).getByText('95 °C').className).not.toMatch(/text-(pos|neg|rain)/)
})

/** The demo car as a combustion-only car of `cls`: no electric motor, and no energy unless the class runs on it. */
function combustion(cls: string): Partial<Snapshot> {
  const snap = demoSnapshot(4500)
  const car = { ...snap.car!, ve_fraction: null, hybrid: { ...snap.car!.hybrid, motor_state: 0, battery_fraction: null, soc: null } }
  const field = { ...snap.field!, vehicles: snap.field!.vehicles.map((v) => (v.is_player ? { ...v, class: cls } : v)) }
  return { car, field }
}

test('combustion_car_hides_hybrid_and_energy', () => {
  setup(combustion('LMP2'))
  expect(screen.queryByText('Hybride')).toBeNull()
  expect(screen.queryByText('Énergie')).toBeNull()
})

test('gt3_shows_energy_without_hybrid', () => {
  setup(combustion('LMGT3'))
  expect(screen.queryByText('Hybride')).toBeNull()
  expect(screen.getByText('Énergie')).toBeTruthy()
})

test('hybrid_car_shows_both', () => {
  setup()
  expect(screen.getByText('Hybride')).toBeTruthy()
  expect(screen.getByText('Énergie')).toBeTruthy()
})
